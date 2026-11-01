import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCsv, csvColumns, csvValues, parseCsvSchema } from '../src/core/csvTable.ts'
import { CsvRepository } from '../src/main/csvRepository.ts'
import { layoutCsvPreview, wrapCsvPreviewText } from '../src/renderer/src/canvas/csvPreviewLayout.ts'

test('CSV parsing retains quoted commas, escaped quotes, multiline values, BOM, CRLF and trailing blanks', () => {
  const data = parseCsv('\uFEFF镜号,台词,备注\r\n001,"你好，船长, ","他说""出发"""\r\n002,"第一行\r\n第二行",\r\n')
  assert.deepEqual(data.headers, ['镜号', '台词', '备注'])
  assert.deepEqual(data.rows, [['001', '你好，船长, ', '他说"出发"'], ['002', '第一行\r\n第二行', '']])
  assert.deepEqual(parseCsv('名称\t数量\n开场\t2\n', '\t').rows, [['开场', '2']])
  assert.deepEqual(parseCsv('').headers, [])
  assert.deepEqual(parseCsv('名称,数量\n').rows, [])
  assert.throws(() => parseCsv('a,b\n1,"broken'), /未闭合/)
  assert.throws(() => parseCsv('a,b\n1,"good"bad'), /无效字符/)
})

test('irregular CSV rows retain extra data and warn rather than silently dropping cells', () => {
  const data = parseCsv('名称,备注\na\nb,c,d\n')
  assert.ok(data.warning)
  assert.deepEqual(data.headers, ['名称', '备注', ''])
  assert.deepEqual(data.rows, [['a', '', ''], ['b', 'c', 'd']])
})

test('canvas CSV cells wrap Chinese, long tokens and explicit newlines without dropping text', () => {
  const measure = (text: string) => Array.from(text).length
  assert.deepEqual(wrapCsvPreviewText('第一行\r\n第二行\n\n最后一行', 3, measure), ['第一行', '第二行', '', '最后一', '行'])
  const value = '完整显示中文台词以及very-long-reference-without-spaces🚀'
  const lines = wrapCsvPreviewText(value, 7, measure)
  assert.equal(lines.join(''), value)
  assert.ok(lines.length > 5)
  assert.ok(lines.every(line => measure(line) <= 7))
})

test('canvas CSV row heights follow wrapped contents and all preview rows fit the card', () => {
  const text = '这段台词需要完整换行显示，不能在单元格的右侧被截断。'.repeat(4)
  const data = { headers: ['镜号', '画面', '台词'], rows: Array.from({ length: 8 }, (_, index) => [String(index + 1).padStart(2, '0'), index ? text : '短描述', text]) }
  const columns = csvColumns(data, { version: 1, columns: [] })
  const measure = (text: string, fontSize: number) => Array.from(text).length * fontSize
  for (const [width, height] of [[240, 150], [900, 500], [1400, 900]]) {
    const layout = layoutCsvPreview(data, columns, width, height, measure)
    assert.equal(layout.rows.length, 8)
    assert.ok(layout.contentHeight <= height)
    for (const [r, row] of layout.rows.entries()) {
      assert.ok(row.height >= Math.max(...row.cells.map(cell => cell.length)) * layout.lineHeight + layout.padding * 2)
      for (const [c, lines] of row.cells.entries()) {
        assert.equal(lines.join(''), data.rows[r][c])
        assert.ok(lines.every(line => measure(line, layout.fontSize) <= layout.columns[c].width - layout.padding * 2 + .001))
      }
    }
    assert.ok(layout.columns[0].width < layout.columns[1].width)
    assert.ok(layout.rows[0].cells[2].length > 1)
  }
})

test('field inference preserves identifiers, multi values and local image references', () => {
  const data = parseCsv('镜号,时长,状态,标签,参考图,长编号\n001,3.5,待生成,人物|室外,images/shot 1.png,9007199254740993\n002,5,已完成,室内,../images/shot2.jpg,9007199254740994')
  assert.deepEqual(csvColumns(data, { version: 1, columns: [] }).map(c => c.type), ['text', 'number', 'singleSelect', 'multiSelect', 'attachment', 'text'])
  assert.deepEqual(csvValues('["电影感", "冷,暖"]'), ['电影感', '冷,暖'])
  assert.deepEqual(csvValues('人物 | 室外'), ['人物', '室外'])
  assert.deepEqual(csvValues('a,b'), ['a,b'])
})

test('schema follows header names across column reordering and handles repeated headers explicitly', () => {
  const schema = parseCsvSchema({ version: 1, columns: [{ name: '状态', type: 'text' }, { name: '值', occurrence: 1, type: 'singleSelect', options: ['未开始'] }] })
  const columns = csvColumns(parseCsv('值,状态,值\n2,已完成,审核中'), schema)
  assert.deepEqual(columns.map(c => c.type), ['number', 'text', 'singleSelect'])
  assert.deepEqual(columns[2].options, ['未开始', '审核中'])
  assert.throws(() => parseCsvSchema({ version: 2, columns: [] }), /格式无效/)
  assert.throws(() => parseCsvSchema({ version: 1, columns: [{ name: 'a', type: 'text' }, { name: 'a', type: 'number' }] }), /重复/)
  assert.throws(() => parseCsvSchema({ version: 1, columns: [{ name: 'a', type: 'text', width: 0 }] }), /列宽/)
})

async function fixture(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'cfb-csv-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const work = join(root, '素材'), csv = join(work, '分镜.csv')
  await fs.mkdir(work); await fs.writeFile(csv, '\uFEFF镜号,状态,参考图\r\n001,待生成,images/开场.png\r\n')
  return { root, work, csv, repo: new CsvRepository(() => work) }
}

test('saving field metadata never rewrites CSV bytes; stale and corrupt schemas are preserved', async t => {
  const f = await fixture(t), original = await fs.readFile(f.csv)
  const first = await f.repo.read(f.csv)
  assert.equal(first.revision, null)
  const schema = { version: 1 as const, columns: [{ name: '状态', type: 'singleSelect' as const, options: ['待生成', '已完成'] }] }
  const saved = await f.repo.save(f.csv, schema, null)
  assert.ok(saved.ok)
  const reopened = await f.repo.read(f.csv)
  assert.equal(reopened.schema.columns[0].type, 'singleSelect')
  assert.equal((await f.repo.save(f.csv, { version: 1, columns: [] }, null)).ok, false)
  assert.deepEqual(await fs.readFile(f.csv), original)
  await fs.writeFile(f.csv + '.schema.json', '{broken')
  assert.match((await f.repo.read(f.csv)).schemaError!, /字段配置/)
  assert.equal((await f.repo.save(f.csv, schema, reopened.revision)).ok, false)
  assert.equal(await fs.readFile(f.csv + '.schema.json', 'utf8'), '{broken')
})

test('attachments resolve relative to the CSV, permit in-root parents and reject symlink escapes and URLs', async t => {
  const f = await fixture(t)
  await fs.mkdir(join(f.work, 'images')); await fs.mkdir(join(f.work, '分镜'))
  await fs.writeFile(join(f.work, 'images', '开场.png'), 'test-image')
  const nested = join(f.work, '分镜', 'a.csv'); await fs.writeFile(nested, '图\n')
  const outside = join(f.root, 'secret.png'); await fs.writeFile(outside, 'outside')
  await fs.symlink(outside, join(f.work, 'images', 'link.png'))
  const result = await f.repo.attachments(nested, ['../images/开场.png', '../images/link.png', 'https://example.com/image.png', outside, '../../secret.png', '../images/missing.png'])
  assert.equal(result[0].path, join(f.work, 'images', '开场.png'))
  assert.ok(result[0].url?.startsWith('cfb://local/'))
  assert.ok(result.slice(1).every(item => !item.url && item.error))
  assert.equal(result.at(-1)?.error, '图片未找到')
  await fs.symlink(outside, f.csv + '.schema.json')
  assert.equal((await f.repo.save(f.csv, { version: 1, columns: [] }, null)).ok, false)
  assert.equal(await fs.readFile(outside, 'utf8'), 'outside')
})

test('table reader refuses files outside the selected workspace and sees external CSV changes', async t => {
  const f = await fixture(t), outside = join(f.root, 'outside.csv')
  await fs.writeFile(outside, 'private\ndata')
  await assert.rejects(f.repo.read(outside), /素材库/)
  await fs.writeFile(f.csv, '状态,镜号\n已完成,002\n')
  assert.deepEqual((await f.repo.read(f.csv)).data.rows, [['已完成', '002']])
})
