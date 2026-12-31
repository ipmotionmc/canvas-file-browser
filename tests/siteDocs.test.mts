import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { appCall, lintManifest, pluginCalls, pluginManifest } from '../src/core/plugins.ts'
import { agentFiles, fill, pageBody, readDocs, render, siteUrl } from '../scripts/siteDocs.ts'

const pages = readDocs(), template = readFileSync(join(import.meta.dirname, '../website/docs/index.html'), 'utf8')

test('every page is complete, and its links lead somewhere', () => {
  assert.equal(pages[0].slug, 'index')
  assert.equal(new Set(pages.map((p) => p.order)).size, pages.length)
  for (const page of pages) {
    const html = fill(template, page, pages)
    assert.doesNotMatch(html, /<!--|\.md"(?! )[^>]*>(?!查看原文)[^<]*<\/a>/, page.slug)
    assert.equal(html.match(/<h1/g)?.length, 1)
    // Relative links stay on the site and name an existing page.
    for (const [, href] of pageBody(page, pages).matchAll(/<a href="([^"]+)"/g)) {
      if (/^https:\/\//.test(href) || href.startsWith('#') || href.endsWith('.md')) continue
      const slug = new URL(href, 'http://x/docs/' + (page.slug === 'index' ? '' : page.slug + '/')).pathname.replace(/^\/docs\/|\/$/g, '')
      assert.ok(pages.some((p) => p.slug === (slug || 'index')), page.slug + ' links to ' + href)
    }
    const { headings } = render(page.text, (href) => href)
    assert.equal(new Set(headings.map((h) => h.id)).size, headings.length)
    for (const { level } of headings) assert.ok(level > 1, 'the title is the only first heading')
  }
})

test('agents get all of it as Markdown with whole addresses', () => {
  const files = agentFiles(pages)
  for (const page of pages) {
    const text = files['docs/' + page.slug + '.md']
    assert.ok(text.startsWith('# ' + page.title + '\n'))
    assert.doesNotMatch(text, /\]\((?!https:\/\/)/, page.slug)
    assert.doesNotMatch(text, /<!-- /)
    assert.ok(files['llms-full.txt'].includes(text))
    if (page.slug !== 'index') assert.ok(files['llms.txt'].includes(`(${siteUrl}docs/${page.slug}.md)`))
  }
})

test('Markdown becomes text, never markup of its own', () => {
  const { html } = render('a <b onclick=x> `<i>` **c** [d](x.md)\n\n| a | b |\n| --- | --- |\n| `x\\|y` | |\n\n```html\n<script>\n```\n\n> q\n\n1. one\n   - two', (href) => href + '?')
  assert.match(html, /a &lt;b onclick=x&gt; <code>&lt;i&gt;<\/code> <strong>c<\/strong> <a href="x\.md\?">d<\/a>/)
  assert.match(html, /<td><code>x\|y<\/code><\/td><td><\/td>/)
  assert.match(html, /<pre tabindex="0"><code>&lt;script&gt;<\/code><\/pre>\s*<blockquote><p>q<\/p><\/blockquote>\s*<ol><li>one<ul><li>two<\/li><\/ul><\/li><\/ol>/)
})

test('the page about writing plugins keeps up with the application', () => {
  const text = pages.find((p) => p.slug === 'write-plugin')!.text
  for (const [call, spec] of Object.entries(pluginCalls)) if (!('only' in spec)) assert.ok(text.includes('bohu.' + call.replace('agent.ready', 'agent.serve').replace('plugins.use', 'use')), call)
  for (const field of Object.keys(pluginManifest.shape)) assert.ok(text.includes('`' + field + '`'), field)
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(text)![1])
  assert.deepEqual(lintManifest(example, (path) => path === 'ui/index.html').problems, [])
})

test('the example with a page of its own works in the application as it is written', async () => {
  const text = pages.find((p) => p.slug === 'plugin-apps')!.text, code = (name: string) => new RegExp('```' + name + '\\n([\\s\\S]*?)```').exec(text)![1]
  assert.deepEqual(lintManifest(JSON.parse(code('json')), (path) => path === 'ui/index.html').problems, [])
  const own = ['use', 'me', 'on', 'ready', 'look', 't', 'url', 'save']
  for (const [, name] of code('html').matchAll(/bohu\.([a-z]+(?:\.[a-z]+)?)(?=[.()])/g)) if (!own.includes(name.split('.')[0])) assert.ok(appCall(name), name)
  const { default: plugin } = await import('data:text/javascript,' + encodeURIComponent(code('js')))
  assert.deepEqual([typeof plugin.start, Object.keys(plugin.methods)], ['function', ['count']])
  for (const call of Object.keys(pluginCalls)) assert.equal(text.includes('`bohu.' + call.replace('plugins.use', 'use') + '('), appCall(call), call)
})
