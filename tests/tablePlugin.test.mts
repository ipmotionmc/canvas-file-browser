import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { csvData, csvText, insertColumn, insertRows, openCsv, removeColumn, removeRows, renameColumn, setCells } from '../src/core/csvDoc.ts'
import { inferField } from '../src/core/csvTable.ts'
import { shotDraft } from '../src/core/shotDraft.ts'
import { csvColumns } from '../src/core/csvTable.ts'

const root = join(import.meta.dirname, '..')

test('editing one cell leaves every other byte as it was written', () => {
  const text = '﻿编号,说明,备注\r\n001,"他说""走""",\r\n"002",第二行,"a\r\nb"\r\n003,短行\r\n'
  const doc = openCsv('a.csv', text)
  assert.equal(csvText(doc), text)
  assert.equal(csvText(setCells(doc, [{ row: 1, column: 1, value: '新,值' }])), text.replace('第二行', '"新,值"'))
  assert.equal(csvText(setCells(doc, [{ row: 0, column: 0, value: '001' }])), text)
  // Only as many separators as the new cell needs.
  assert.equal(csvText(setCells(doc, [{ row: 2, column: 2, value: 'x' }])), text.replace('003,短行', '003,短行,x'))
  assert.equal(csvText(doc), text, 'the earlier table is kept for undo')
  assert.throws(() => setCells(doc, [{ row: 9, column: 0, value: '' }]), /超出/)
})
test('rows and fields come and go without touching the rest', () => {
  const doc = openCsv('a.csv', 'a,b\n1,2')
  assert.equal(csvText(insertRows(doc, 1, [['3', '4']])), 'a,b\n1,2\n3,4')
  assert.equal(csvText(insertRows(doc, 0, [[], ['x']])), 'a,b\n,\nx,\n1,2')
  assert.equal(csvText(removeRows(doc, [0])), 'a,b\n')
  assert.equal(csvText(insertColumn(doc, 1, '新')), 'a,新,b\n1,,2')
  assert.equal(csvText(removeColumn(doc, 0)), 'b\n2')
  assert.equal(csvText(renameColumn(doc, 1, '名,称')), 'a,"名,称"\n1,2')
  assert.throws(() => removeColumn(openCsv('a.csv', 'a\n1\n'), 0), /至少/)
  // A lone empty cell would otherwise make its line disappear.
  const one = insertRows(openCsv('a.csv', 'a\n1\n'), 1, [['']])
  assert.equal(csvData(openCsv('a.csv', csvText(one))).rows.length, 2)
  assert.equal(csvText(insertRows(openCsv('a.csv', 'a,b'), 0, [['1', '2']])), 'a,b\n1,2')
})
test('types follow from the content', () => {
  const cases: [string, string[], string][] = [
    ['镜号', ['01', '02'], 'text'], ['数量', ['1', '2.5', ''], 'number'], ['完成度', ['10%', '100%'], 'percent'], ['拍摄', ['2026-1-5', '2026/12/25', '2026年3月1日'], 'date'],
    ['通过', ['是', '否', ''], 'checkbox'], ['素材', ['a/1.png', 'b.mp4|c.wav'], 'attachment'], ['网址', ['https://a.com/x', 'http://b.cn'], 'url'], ['场景', ['室内', '室外', '室内', '室内'], 'singleSelect'],
    ['人物', ['甲|乙', '丙'], 'multiSelect'], ['台词', ['你好。', '再见。', '你好。', '你好。'], 'text'], ['电话', ['13800138000123456', '13800138000123457'], 'text'], ['空', ['', ''], 'text'], ['版本', ['1.0.1', '1.0.2'], 'text'],
  ]
  for (const [name, values, type] of cases) assert.equal(inferField(name, values), type, name)
})
test('a row becomes a draft and only pictures are references', () => {
  const data = csvData(openCsv('a.csv', '镜号,画面,时长,参考图\n03,海边,6,a.png|b.mp4\n')), columns = csvColumns(data, { version: 1, columns: [] })
  const draft = shotDraft('video', columns, { index: 0, cells: data.rows[0] }, true)
  assert.deepEqual([draft.title, draft.text, draft.duration, draft.refs], ['镜头-03', '海边', 6, ['a.png']])
})
test('the bundled table functions are current', async () => {
  const { buildShared } = await import('../scripts/build-plugins.mjs')
  for (const [file, text] of Object.entries(await buildShared(false))) assert.equal(readFileSync(join(root, file), 'utf8'), text, file + ' is outdated, run npm run plugins:build')
})
test('sorting, filtering and field order are computed from the rows alone', () => {
  const read = (name: string) => readFileSync(join(root, 'plugins/table/ui', name), 'utf8')
  const page = runInNewContext(read('csv.js').replace('"use strict";', '') + read('view.js') + '\n;({ Csv, arrange, inOrder, emptyView, keyOf, toBook, storedFor, lanesOf, writeDay, monthDays })', { document: { createElement: () => ({ getContext: () => ({}) }) } })
  const rows = [['a', '10', '甲|乙', '2026-1-9'], ['b', '9', '', '2026-01-10'], ['c', '', '乙', '2025-12-31'], ['B2', '10', '丙', '']]
  const columns = page.Csv.csvColumns({ headers: ['名称', '数', '标签', '日期'], rows }, { version: 1, columns: [] })
  const see = (part: object, find = '') => [...page.arrange(rows, columns, { ...page.emptyView(), ...part }, find)]
  const [name, count, tags, day] = columns.map(page.keyOf)
  assert.deepEqual(see({}), [0, 1, 2, 3])
  assert.deepEqual(see({ sorts: [{ column: count, down: false }] }), [1, 0, 3, 2], 'numbers by value, empty last')
  assert.deepEqual(see({ sorts: [{ column: count, down: true }, { column: name, down: true }] }), [3, 0, 1, 2])
  assert.deepEqual(see({ sorts: [{ column: day, down: false }] }), [2, 0, 1, 3], 'dates by day')
  assert.deepEqual(see({ filters: [{ column: tags, test: 'in', value: ['乙'] }] }), [0, 2])
  assert.deepEqual(see({ filters: [{ column: tags, test: 'in', value: [''] }] }), [1])
  assert.deepEqual(see({ filters: [{ column: count, test: 'more', value: '9' }] }), [0, 3])
  assert.deepEqual(see({ filters: [{ column: count, test: 'more', value: '' }, { column: 'gone', test: 'is', value: 'x' }] }), [0, 1, 2, 3])
  assert.deepEqual(see({}, 'b'), [1, 3])
  assert.deepEqual(see({ hidden: [name] }, 'b'), [], 'hidden fields are not searched')
  assert.deepEqual([...page.inOrder(columns, [tags, name])].map((c: any) => c.name), ['标签', '日期', '名称', '数'])

  // The settings from before there were several views become the first one.
  const old = page.toBook({ types: { a: 'date' }, widths: { a: 90 }, hidden: [], order: [], sorts: [], filters: [], folded: [] }, '表格')
  assert.deepEqual([old.list.length, old.list[0].name, old.list[0].kind, old.list[0].widths.a, old.types.a, old.active === old.list[0].id], [1, '表格', 'grid', 90, 'date', true])
  assert.equal(page.toBook({ list: [{ id: 'x', kind: 'gone' }] }, '表格').list[0].kind, 'grid')
  // A header changed elsewhere keeps the views while half of the fields are the same.
  const stored = { k: { path: 'a.csv', headers: ['一', '二', '三'], at: 1, view: 'kept' } }
  assert.equal(page.storedFor(stored, 'other', 'a.csv', ['一', '二', '四']), 'kept')
  assert.equal(page.storedFor(stored, 'other', 'a.csv', ['甲', '乙', '一']), undefined)
  assert.equal(page.storedFor(stored, 'other', 'b.csv', ['一', '二', '三']), undefined)
  const lanes = page.lanesOf([0, 1, 2, 3], [['b'], [''], ['a'], ['b']], { index: 0, type: 'singleSelect' }, ['a', '空的'])
  assert.deepEqual(JSON.parse(JSON.stringify(lanes)), { lanes: [{ value: 'a', list: [2] }, { value: '空的', list: [] }, { value: 'b', list: [0, 3] }, { value: '', list: [1] }], fresh: ['b'] })
  for (const [value, sample, day] of [['2026/1/5', '', '2026/2/9'], ['', '2026年1月5日', '2026年2月9日'], ['2026-01-05 08:30', '', '2026-02-09 08:30'], ['', undefined, '2026-02-09']]) assert.equal(page.writeDay('2026-02-09', value, sample), day)
  assert.deepEqual([page.monthDays('2026-12')[0], page.monthDays('2026-12').length, page.monthDays('2026-02').length], ['2026-11-30', 35, 35])
})
