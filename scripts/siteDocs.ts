// The documentation of the website. website/docs/*.md is the only source: people get pages from it, agents get the
// same Markdown beside every page, and llms.txt and llms-full.txt name and hold all of it.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { SyntaxNode } from '@lezer/common'
import type { Plugin } from 'vite'
import { lookTokens } from '../src/core/pluginLook'
import { permissionPoints, pluginCalls } from '../src/core/plugins'
import { markdown, tableCells } from '../src/renderer/src/agent/markdown'

export const siteUrl = 'https://www.shinghan.com/canvas/'
const folder = resolve(import.meta.dirname, '../website/docs')
interface Model { label: string; kind: 'image' | 'video' | 'audio'; sizes: string[]; duration?: { min: number; max: number }; references: Record<'image' | 'video' | 'audio', number> }
const models: Model[] = JSON.parse(readFileSync(resolve(import.meta.dirname, '../services/generation/models.json'), 'utf8')).models
export interface DocPage { slug: string; title: string; description: string; order: number; text: string }

const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((row) => '| ' + row.map((cell) => cell.replaceAll('|', '\\|')).join(' | ') + ' |').join('\n')
/** "name(arguments) → result。What it does." */
const callTable = (calls: { doc: string }[]) => table(['接口', '说明'], calls.map(({ doc }) => {
  const end = doc.indexOf('。')
  return ['`bohu.' + (end < 0 ? doc : doc.slice(0, end)) + '`', end < 0 ? '' : doc.slice(end + 1)]
}))
/** Points that follow from something else in the manifest. */
const implied: Record<string, string> = { files: '写了 `views` 或 `projects`', backend: '写了 `main`', process: '`permissions` 里写 `process`，或写了 `server`', agent: '写了 `projects[].agent.tools`', background: '写了 `app.background` 或 `server.keep`', notify: '写了 `app`' }
/** What the application knows better than a page written by hand. */
const generated: Record<string, () => string> = {
  models: () => {
    const kinds = { image: '图片', video: '视频', audio: '音频' } as const
    const count = (r: Model['references']) => (Object.keys(kinds) as (keyof typeof kinds)[]).flatMap((k) => r[k] ? [`${kinds[k]} ${r[k]}`] : []).join('、')
    return table(['模型', '类型', '规格', '时长', '参考素材上限'], models.map((m) =>
      [m.label, kinds[m.kind], m.sizes.join('、'), m.duration ? `${m.duration.min}–${m.duration.max} 秒` : '—', count(m.references)]))
  },
  'plugin-permissions': () => table(['权限', '含义', '怎么申请'], Object.entries(permissionPoints).map(([id, { label, about }]) => [label, about, implied[id] ?? '`permissions` 里写 `' + id + '`'])),
  'plugin-calls': () => callTable(Object.values(pluginCalls).filter((c) => !('only' in c))),
  'plugin-app-calls': () => callTable(Object.values(pluginCalls).filter((c) => 'app' in c)),
  'plugin-look': () => table(['变量', '用途'], Object.entries(lookTokens).map(([name, use]) => ['`--' + name + '`', use])),
}

export function readDocs(): DocPage[] {
  return readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => {
    const raw = readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n'), front = /^---\n([\s\S]*?)\n---\n+/.exec(raw)
    if (!front) throw Error('website/docs/' + name + ' needs title, description and order')
    const field = (key: string) => { const value = new RegExp('^' + key + ': *(.+)$', 'm').exec(front[1])?.[1].trim(); if (!value) throw Error('website/docs/' + name + ' has no ' + key); return value }
    const text = raw.slice(front[0].length).trim().replace(/^<!-- ([\w-]+) -->$/gm, (_, key: string) => {
      if (!generated[key]) throw Error('website/docs/' + name + ' asks for an unknown part: ' + key)
      return generated[key]()
    })
    return { slug: name.slice(0, -3), title: field('title'), description: field('description'), order: Number(field('order')), text }
  }).sort((a, b) => a.order - b.order)
}

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export interface Rendered { html: string; headings: { id: string; text: string; level: number }[] }
/** Our own pages, so the Markdown is trusted; still nothing in it becomes HTML by itself. */
export function render(source: string, link: (href: string) => string): Rendered {
  const headings: Rendered['headings'] = [], used = new Map<string, number>()
  const read = (node: SyntaxNode) => source.slice(node.from, node.to)
  const children = (node: SyntaxNode) => { const list: SyntaxNode[] = []; for (let n = node.firstChild; n; n = n.nextSibling) list.push(n); return list }
  const text = (from: number, to: number) => escape(source.slice(from, to).replace(/\n\s*(?:> ?)*/g, '\n'))
  const plain = (html: string) => html.replace(/<[^>]+>/g, '')
  /** Text between the marks, with what the marks mean. */
  const inline = (node: SyntaxNode, from = node.from, to = node.to): string => {
    let out = '', at = from
    for (const n of children(node)) {
      if (n.from < from || n.to > to) continue
      out += text(at, n.from) + span(n)
      at = n.to
    }
    return out + text(at, to)
  }
  const span = (n: SyntaxNode): string => {
    const marks = children(n)
    switch (n.name) {
      case 'InlineCode': return '<code>' + escape(source.slice(marks[0].to, marks[marks.length - 1].from).replaceAll('\\|', '|')) + '</code>'
      case 'StrongEmphasis': return '<strong>' + inline(n, marks[0].to, marks[marks.length - 1].from) + '</strong>'
      case 'Emphasis': return '<em>' + inline(n, marks[0].to, marks[marks.length - 1].from) + '</em>'
      case 'Link': {
        const url = marks.find((m) => m.name === 'URL')
        if (!url) return text(n.from, n.to)
        return `<a href="${escape(link(read(url)))}">` + inline(n, marks[0].to, marks[1].from) + '</a>'
      }
      case 'URL': return `<a href="${escape(read(n))}">${escape(read(n))}</a>`
      case 'Escape': return escape(source.slice(n.from + 1, n.to))
      case 'QuoteMark': case 'HeaderMark': case 'ListMark': return ''
      case 'SoftBreak': return '\n'
      default: return text(n.from, n.to)
    }
  }
  const block = (n: SyntaxNode): string => {
    const heading = /^ATXHeading([1-6])$/.exec(n.name)
    if (heading) {
      const html = inline(n, children(n)[0].to).trim(), name = plain(html), level = Number(heading[1])
      const base = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, ''), seen = used.get(base) ?? 0
      used.set(base, seen + 1)
      const id = seen ? base + '-' + (seen + 1) : base
      headings.push({ id, text: name, level })
      return `<h${level} id="${id}">${html}</h${level}>`
    }
    switch (n.name) {
      case 'Paragraph': return '<p>' + inline(n) + '</p>'
      case 'BulletList': return '<ul>' + children(n).map(block).join('') + '</ul>'
      case 'OrderedList': return '<ol>' + children(n).map(block).join('') + '</ol>'
      case 'ListItem': {
        const parts = children(n).filter((c) => c.name !== 'ListMark')
        return '<li>' + parts.map((c) => c.name === 'Paragraph' ? inline(c) : block(c)).join('') + '</li>'
      }
      case 'Blockquote': return '<blockquote>' + children(n).filter((c) => c.name !== 'QuoteMark').map(block).join('') + '</blockquote>'
      case 'FencedCode': {
        const code = children(n).filter((c) => c.name === 'CodeText')
        return '<pre tabindex="0"><code>' + escape(code.length ? source.slice(code[0].from, code[code.length - 1].to) : '') + '</code></pre>'
      }
      case 'Table': {
        const row = (r: SyntaxNode, tag: string) => '<tr>' + tableCells(r).map((c) => `<${tag}>${c ? inline(c) : ''}</${tag}>`).join('') + '</tr>'
        const rows = children(n)
        return '<div class="table" tabindex="0"><table><thead>' + rows.filter((r) => r.name === 'TableHeader').map((r) => row(r, 'th')).join('') + '</thead><tbody>' + rows.filter((r) => r.name === 'TableRow').map((r) => row(r, 'td')).join('') + '</tbody></table></div>'
      }
      default: throw Error('The documentation does not support ' + n.name + ': ' + read(n).slice(0, 80))
    }
  }
  return { html: children(markdown.parse(source).topNode).map(block).join('\n'), headings }
}

/** The address of a page from another one. All of them sit in docs/, the first one at its root. */
const up = (from: DocPage) => from.slug === 'index' ? './' : '../'
const place = (page: DocPage) => page.slug === 'index' ? '' : page.slug + '/'
export function pageBody(page: DocPage, all: DocPage[]) {
  const { html, headings } = render(page.text, (href) => {
    const local = /^([\w-]+)\.md(#.+)?$/.exec(href)
    if (!local) return href
    const target = all.find((p) => p.slug === local[1])
    if (!target) throw Error('website/docs/' + page.slug + '.md links to a missing page: ' + href)
    return (up(page) + place(target) || './') + (local[2] ?? '')
  })
  const at = all.indexOf(page), near = (other: DocPage | undefined, word: string) => other ? `<a href="${up(page) + place(other)}"><small>${word}</small>${escape(other.title)}</a>` : '<span></span>'
  const sections = headings.filter((h) => h.level === 2), raw = up(page) + page.slug + '.md'
  return `<div class="docs">
<nav class="docs-pages" aria-label="文档目录"><details open><summary>文档目录</summary><ul>${all.map((p) => `<li><a href="${up(page) + place(p)}"${p === page ? ' aria-current="page"' : ''}>${escape(p.title)}</a></li>`).join('')}</ul></details></nav>
<main><article><h1>${escape(page.title)}</h1><p class="lead">${escape(page.description)}</p>
<p class="docs-raw"><button type="button" data-copy="${raw}">复制为 Markdown</button><a href="${raw}">查看原文</a></p>
${html}</article><nav class="docs-near" aria-label="上一页和下一页">${near(all[at - 1], '上一页')}${near(all[at + 1], '下一页')}</nav></main>
${sections.length > 1 ? `<nav class="docs-sections" aria-label="本页内容"><strong>本页内容</strong><ul>${sections.map((h) => `<li><a href="#${h.id}">${escape(h.text)}</a></li>`).join('')}</ul></nav>` : ''}
</div>`
}

/** The Markdown an agent gets. Links are whole addresses, because it may read the file on its own. */
export const pageMarkdown = (page: DocPage) => `# ${page.title}\n\n> ${page.description}\n\n` + page.text.replace(/\]\(([\w-]+\.md)(#[^)]*)?\)/g, (_, file: string, hash = '') => `](${siteUrl}docs/${file}${hash})`) + '\n'
export function agentFiles(all: DocPage[]): Record<string, string> {
  const [first, ...rest] = all
  return {
    ...Object.fromEntries(all.map((page) => ['docs/' + page.slug + '.md', pageMarkdown(page)])),
    'llms.txt': `# 唐伯虎\n\n> ${first.description}\n\n以下页面都是 Markdown。需要全部内容时读取 ${siteUrl}llms-full.txt 。\n\n## 文档\n\n${rest.map((p) => `- [${p.title}](${siteUrl}docs/${p.slug}.md): ${p.description}`).join('\n')}\n\n## 其他\n\n- [下载](${siteUrl}download/): 安装包、系统要求和更新日志\n`,
    'llms-full.txt': all.map(pageMarkdown).join('\n---\n\n'),
  }
}

/** Fills the one template, which the build knows as docs/index.html, for a page. */
export function fill(template: string, page: DocPage, all: DocPage[]) {
  const deep = page.slug === 'index' ? template : template.replace(/((?:src|href)=")\.\.\//g, '$1../../')
  const name = page.slug === 'index' ? page.title : page.title + ' · 唐伯虎文档'
  return deep.replace('<!--docs-title-->', () => escape(name)).replace('<!--docs-description-->', () => escape(page.description))
    .replace('<!--docs-markdown-->', () => up(page) + page.slug + '.md').replace('data-root=""', `data-root="${page.slug === 'index' ? '../' : '../../'}"`).replace('<!--docs-->', () => pageBody(page, all))
}

export function siteDocs(): Plugin {
  return {
    name: 'site-docs',
    configureServer(server) {
      server.watcher.add(folder)
      server.watcher.on('change', (file) => { if (file.startsWith(folder)) server.ws.send({ type: 'full-reload' }) })
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0], all = readDocs()
        const file = agentFiles(all)[path.slice(1)]
        if (file) { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return void res.end(file) }
        const slug = /^\/docs\/(?:([\w-]+)\/)?$/.exec(path), page = slug && all.find((p) => p.slug === (slug[1] ?? 'index'))
        if (!page) return next()
        const template = readFileSync(join(folder, 'index.html'), 'utf8')
        server.transformIndexHtml('/docs/index.html', fill(template, page, all)).then((html) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html) }, next)
      })
    },
    // After Vite wrote the addresses of scripts and styles into the template.
    generateBundle: { order: 'post', handler(_, bundle) {
      const built = bundle['docs/index.html']
      if (built?.type !== 'asset') return
      const template = String(built.source), all = readDocs()
      for (const page of all) {
        const html = fill(template, page, all)
        if (page.slug === 'index') built.source = html
        else this.emitFile({ type: 'asset', fileName: 'docs/' + page.slug + '/index.html', source: html })
      }
      for (const [fileName, source] of Object.entries(agentFiles(all))) this.emitFile({ type: 'asset', fileName, source })
    } },
  }
}
