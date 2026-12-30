import test from 'node:test'
import assert from 'node:assert/strict'
import { editSkillDocument, readSkillDocument, writeSkillDocument } from '../src/core/skillDocument.ts'

test('an application skill survives SKILL.md export and preview without acquiring executable abilities', () => {
  const skill = {
    id: '1234',
    group: '我的' as const,
    title: '评论选题',
    summary: '反馈 #1: 归类',
    instructions: '## 要求\n\n引用原表行号。\n\n---\n结束',
  }
  const text = writeSkillDocument(skill)
  const imported = readSkillDocument('\uFEFF' + text.replaceAll('\n', '\r\n'), 'duplicate')
  assert.deepEqual(imported, { ...skill, slug: 'my-skill', id: 'duplicate' })
  assert.equal(writeSkillDocument(imported), text)
})
test('only allow instruction and display fields, not embedded task attributes', () => {
  const text =
    '---\nname: sample\ndescription: >-\n  read\n  comments\ncapture: download\nid: research\ngroup: 采集\n---\nReview.'
  assert.deepEqual(readSkillDocument(text, 'new'), {
    id: 'new',
    group: '我的',
    title: 'sample',
    slug: 'sample',
    summary: 'read comments',
    instructions: 'Review.',
  })
})
test('invalid documents fail before saving a skill', () => {
  for (const text of [
    'no header',
    '---\nname: ../test\ndescription: demo\n---\nDo it',
    '---\nname: test\n---\nDo it',
    '---\nname: sample\ndescription: good\n---\n',
    '---\nname: &a test\ndescription: *a\n---\nhi',
    '太'.repeat(60000),
  ])
    assert.throws(() => readSkillDocument(text, 'new'))
})

test('creative workflows can be imported and round-tripped as ordinary skills', async () => {
  const { readFile } = await import('node:fs/promises')
  for (const name of ['creative-memory', 'film-review', 'revise-shot']) {
    const source = await readFile(new URL('../skills/' + name + '/SKILL.md', import.meta.url), 'utf8')
    const skill = readSkillDocument(source, name)
    assert.equal(skill.slug, name)
    assert.equal(skill.capture, undefined)
    assert.deepEqual(readSkillDocument(writeSkillDocument(skill), name), skill)
  }
})

test('editing keeps what the author wrote in the header', () => {
  const text = '---\nname: hook\ndescription: 找开头\nlicense: MIT # ours\nallowed-tools: Read\nmetadata:\n  author: a\n---\n正文\n'
  const next = editSkillDocument(text, { title: '开头', summary: '找开头', instructions: '新正文' })
  assert.match(next, /license: MIT # ours\nallowed-tools: Read\nmetadata:\n {2}author: a\n {2}display-name: 开头\n---\n\n新正文\n$/)
  assert.deepEqual([readSkillDocument(next, '').title, readSkillDocument(next, '').slug], ['开头', 'hook'])
})
