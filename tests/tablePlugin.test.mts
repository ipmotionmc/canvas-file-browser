import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { csvData, csvText, insertColumn, insertRows, openCsv, removeColumn, removeRows, renameColumn, setCells } from '../src/core/csvDoc.ts'
import { inferField } from '../src/core/csvTable.ts'
import { shotDraft, storyboardPreset } from '../src/core/shotDraft.ts'
import { namesField, presetFits, presetProblem } from '../src/core/draftPreset.ts'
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
    ['镜号', ['01', '02'], 'text'], ['数量', ['1', '2.5', ''], 'number'], ['完成度', ['10%', '100%'], 'percent'], ['拍摄', ['2026-1-5', '2026/12/25', '2026年3月1日'], 'date'], ['采集时间', ['2026-12-13T14:25:17.341Z', '2026-12-13T22:25:17+08:00'], 'date'],
    ['通过', ['是', '否', ''], 'checkbox'], ['素材', ['a/1.png', 'b.mp4|c.wav'], 'attachment'], ['网址', ['https://a.com/x', 'http://b.cn'], 'url'], ['场景', ['室内', '室外', '室内', '室内'], 'singleSelect'],
    ['人物', ['甲|乙', '丙'], 'multiSelect'], ['台词', ['你好。', '再见。', '你好。', '你好。'], 'text'], ['电话', ['13800138000123456', '13800138000123457'], 'text'], ['空', ['', ''], 'text'], ['角色', ['../资料/角色.csv#R01', '角色.csv#阿宁|角色.csv#老周', ''], 'link'], ['参考图', ['角色.csv#阿宁'], 'link'], ['备注', ['见 角色.csv#1', '无'], 'text'], ['版本', ['1.0.1', '1.0.2'], 'text'],
  ]
  for (const [name, values, type] of cases) assert.equal(inferField(name, values), type, name)
})
test('a | inside dialogue does not turn the column into choices', () => {
  const lines = ['你已添加了周屿，现在可以开始聊天了。', '滴我猫头上了。', '那猫呢', '素材/图片/猫被滴水.png', '2', '改到一半的话|没事，你忙。']
  assert.equal(inferField('内容', lines), 'text')
  // Chats often have no punctuation at all. One | among many lines is still only a character.
  const chat = Array.from({ length: 60 }, (_, i) => '还漏吗 ' + i)
  assert.equal(inferField('内容', [...chat, '不漏|漏了']), 'text')
  // Lists of people, numbers and files stay lists, and one remark among them changes nothing.
  assert.equal(inferField('来源', ['S01|S02', 'S16|S20', 'S03']), 'multiSelect')
  assert.equal(inferField('文件', ['定稿/高烈.png|定稿/安伯.png', '底稿.md']), 'multiSelect')
  assert.equal(inferField('介绍人', [...Array.from({ length: 12 }, (_, i) => '人物.csv#R' + i + '|丁君羊'), '长山中学特别小组（姚仲明等）']), 'multiSelect')
  assert.equal(inferField('卖点', ['["轻", "冷,暖"]', '["快"]']), 'multiSelect')
})
test('choices are short; what reads as a sentence is text whatever the column is called', () => {
  const long = ['已拍，最后一句换成录音版', '已拍，碑面特写本地重做', '还没有开始，等演员档期', '已拍，旁白已补录']
  for (const name of ['状态', '类型', '优先级', '标签', 'type']) assert.equal(inferField(name, long), 'text', name)
  assert.equal(inferField('状态', ['待拍', '已拍', '已拍']), 'singleSelect')
  assert.equal(inferField('标签', ['室外', '夜|雨']), 'multiSelect')
  assert.equal(inferField('状态', []), 'singleSelect', 'an empty column goes by its name')
  // One remark among many short values does not turn the rest into text.
  assert.equal(inferField('状态', [...Array.from({ length: 20 }, () => '已拍'), '已拍，最后一句换成录音版']), 'singleSelect')
  // Options that come back again and again may be a little longer.
  assert.equal(inferField('影响力', ['4 都城大寺或顶级学府', '2 一城一地', '2 一城一地', '4 都城大寺或顶级学府']), 'singleSelect')
  assert.equal(inferField('Stage', ['Waiting for approval', 'In progress', 'In progress', 'Waiting for approval']), 'singleSelect')
  // Lines of a script that happen to repeat are still lines.
  assert.equal(inferField('内容', ['还漏吗，今天湿度大', '不漏。', '还漏吗，今天湿度大', '不漏。']), 'text')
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
  const page = runInNewContext(read('csv.js').replace('"use strict";', '') + 'const linksIn = () => [];' + read('view.js') + '\n;({ Csv, arrange, inOrder, emptyView, keyOf, toBook, storedFor, lanesOf, writeDay, monthDays, dayOf, localTime })', { document: { createElement: () => ({ getContext: () => ({}) }) } })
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
  assert.deepEqual(JSON.parse(JSON.stringify(lanes)), { lanes: [{ value: '', list: [1] }, { value: 'a', list: [2] }, { value: '空的', list: [] }, { value: 'b', list: [0, 3] }], fresh: ['b'] })
  for (const [value, sample, day] of [['2026/1/5', '', '2026/2/9'], ['', '2026年1月5日', '2026年2月9日'], ['2026-01-05 08:30', '', '2026-02-09 08:30'], ['', undefined, '2026-02-09']]) assert.equal(page.writeDay('2026-02-09', value, sample), day)
  assert.match(page.localTime('2026-12-13T14:25:17.341Z'), /^2026-12-1[34] \d\d:\d\d$/)
  assert.equal(page.localTime('2026-12-13 08:30'), '2026-12-13 08:30')
  const moved = page.writeDay('2026-12-20', '2026-12-13T14:25:17.341Z')
  assert.deepEqual([page.dayOf(moved), page.localTime(moved).slice(11)], ['2026-12-20', page.localTime('2026-12-13T14:25:17.341Z').slice(11)])
  assert.deepEqual([page.monthDays('2026-12')[0], page.monthDays('2026-12').length, page.monthDays('2026-02').length], ['2026-11-30', 35, 35])
})

test('formulas compute numbers, text, days and lists, and explain what is wrong', () => {
  const page = runInNewContext(readFileSync(join(root, 'plugins/table/ui/formula.js'), 'utf8') + '\n;({ compileFormula, asText, renameInFormula, asDate })')
  const values: Record<string, unknown> = { 名称: '雪山', 数量: 3, 单价: 2.5, 完成: true, 空: null, 标签: page.asText && ['画面', '航拍'], 日期: page.asDate('2026-07-03'), 截止: page.asDate('2026/7/10'), '角色.片酬': [100, 250, null], 进度: 0.6 }
  const env = { field: (n: string) => { if (!(n in values)) throw Error('没有字段 ' + n); return values[n] }, all: () => [1, 2, 3, null], once: (_: unknown, run: () => unknown) => run(), linked: (file: string, field?: string) => file === '分镜.csv' ? field ? [5, 6] : ['一', '二'] : [] }
  const run = (text: string) => { const v = page.compileFormula(text).run(env); return typeof v === 'boolean' || v === null ? v : page.asText(v) }
  for (const [text, expected] of [
    ['1 + 2 * 3', '7'], ['(1 + 2) * 3', '9'], ['10 % 3', '1'], ['-{数量} + 1', '-2'], ['0.1 + 0.2', '0.3'], ['{空} + 1', '1'], ['{数量} * {单价}', '7.5'],
    ['{名称} & "-" & {数量}', '雪山-3'], ["'引' & \"号\"", '引号'], ['{数量} >= 3 && {完成}', true], ['FALSE && 1 / 0 > 0', false], ['!{完成}', false], ['{标签} = "航拍"', true], ['{空} = ""', true], ['{名称} != "湖"', true],
    ['IF({数量} > 2, "多", 1 / 0)', '多'], ['IF({数量} > 5, "多")', null], ['SUM({角色.片酬}, 50)', '400'], ['AVERAGE({角色.片酬})', '175'], ['COUNT({角色.片酬})', '2'], ['MAX({角色.片酬})', '250'], ['MIN({日期}, {截止})', '2026-07-03'],
    ['JOIN({标签})', '画面、航拍'], ['JOIN({标签}, " / ")', '画面 / 航拍'], ['PAD({数量}, 3)', '003'], ['LEFT({名称}, 1)', '雪'], ['MID("abcdef", 2, 3)', 'bcd'], ['CONTAINS("Hello", "ELL")', true], ['LEN({名称})', '2'], ['SUBSTITUTE("a-b-c", "-", "+")', 'a+b+c'],
    ['{截止} - {日期}', '7'], ['DAYS({截止}, {日期})', '7'], ['{日期} + 30', '2026-08-02'], ['YEAR({日期}) & "/" & MONTH({日期})', '2026/7'], ['WEEKDAY({日期})', '5'], ['WORKDAY({日期}, 1)', '2026-07-06'], ['{日期} < {截止}', true],
    ['ROUND({数量} / SUM(ALL({数量})) * 100, 1) & "%"', '50%'], ['COUNT(LINKED("分镜.csv"))', '2'], ['SUM(LINKED("分镜.csv", "时长"))', '11'], ['ＳＵＭ', '#NAME?'], ['IF（{完成}，“是”，“否”）', '是'],
  ] as const) {
    let got: unknown
    try { got = run(text) } catch (error) { got = (error as { code: string }).code }
    assert.equal(got, expected, text)
  }
  const why = (text: string) => { try { page.compileFormula(text).run(env); return '' } catch (error) { return (error as { code: string; message: string }).code + ' ' + (error as Error).message } }
  assert.match(why('1 / 0'), /^#DIV\/0! 除数/); assert.match(why('{名称} * 2'), /^#VALUE! 「雪山」不是数字/); assert.match(why('FOO(1)'), /没有函数 FOO/); assert.match(why('SUM(1'), /缺少「\)」/)
  assert.match(why('{数量'), /缺少 }/); assert.match(why('"没有结束'), /引号/); assert.match(why('1 2'), /缺少运算符/); assert.match(why('ROUND()'), /参数个数/); assert.match(why('数量 * 2'), /写成 \{数量\}/); assert.match(why('1 ~ 2'), /无法识别/)
  assert.equal(page.renameInFormula('{角色.名称} & {角色} & "{角色}" & {角色名}', '角色', '人物'), '{人物.名称} & {人物} & "{角色}" & {角色名}')
})

test('storyboards as people write them become usable drafts', () => {
  const draft = (header: string, line: string, kind: 'image' | 'video' = 'video', preset = true) => {
    const data = csvData(openCsv('a.csv', header + '\n' + line + '\n'))
    return shotDraft(kind, csvColumns(data, { version: 1, columns: [] }), { index: 0, cells: data.rows[0] }, preset)
  }
  const drama = '镜号,段落,开始秒,结束秒,时长秒,景别,镜头运动,画面与动作,对白,人物参考,视频文件,状态', shot = '001,01_分手,0,3,3,环境近景,短横移落定,雨打玻璃,我们到此为止吧,characters/林晚.jpg,clips/01.mp4,已合成'
  const one = draft(drama, shot)
  assert.deepEqual([one.text, one.duration, one.askedSeconds, one.refs], ['雨打玻璃\n景别 · 环境近景\n镜头运动 · 短横移落定\n对白 · 我们到此为止吧', 4, 3, ['characters/林晚.jpg']])
  assert.doesNotMatch(draft(drama, shot, 'video', false).text, /clips/)
  const noodles = draft('镜号,起止时间,时长,画面,画面提示词', '01,00:00–00:04,4,清晨的木门,9∶16竖屏写实摄影，老街面馆', 'image')
  assert.deepEqual([noodles.text, noodles.aspectRatio], ['9∶16竖屏写实摄影，老街面馆', '9:16'])
  assert.deepEqual([draft('镜号,时长,画面', '02,11秒（00:43—00:54）,录屏').duration, draft('镜号,时长,画面', '02,40,录屏').duration, draft('镜号,时长,画面', '02,,录屏').aspectRatio], [11, 15, '16:9'])
})

test('presets are plain data that is checked and explained', () => {
  assert.equal(presetProblem(storyboardPreset), '')
  assert.ok(presetFits(storyboardPreset, ['镜号', '时长', '画面与动作']) && !presetFits(storyboardPreset, ['昵称', '评论']) && presetFits({ name: 'x', image: { prompt: ['a'] } }, []))
  assert.ok(namesField(['景别与*'], ' 景别与运镜 ') && !namesField(['景别与*'], '景别') && namesField(['shot id'], 'Shot ID') && !namesField(['a.b'], 'axb'))
  for (const [value, why] of [[[], /对象/], [{}, /name/], [{ name: 'x' }, /image 或 video/], [{ name: 'x', image: { prompt: ['*'] } }, /image/], [{ name: 'x', image: { prompt: ['a'] }, when: ['a'] }, /when/], [{ name: 'x', image: { prompt: ['a'] }, 时长: [] }, /不认识/]] as const) assert.match(presetProblem(value), why)
  const data = csvData(openCsv('a.csv', '序号,口播,画面说明,成片图\n3,买它,海边奔跑,out.png\n')), columns = csvColumns(data, { version: 1, columns: [] })
  const draft = shotDraft('image', columns, { index: 0, cells: data.rows[0] }, { name: '广告', number: ['序号'], title: '广告-', image: { prompt: ['脚本', '画面说明'], add: ['口播'] }, ignore: ['成片*'] })
  assert.deepEqual([draft.title, draft.text, draft.refs], ['广告-3', '海边奔跑\n口播 · 买它', []])
})
