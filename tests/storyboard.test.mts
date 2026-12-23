import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clipboardRows, copyRows, patchCsv } from '../src/core/csvEdit.ts'
import { csvColumns, parseCsv } from '../src/core/csvTable.ts'
import { CsvRepository } from '../src/main/csvRepository.ts'
import { CLOUD_ROOT } from '../src/core/cloud.ts'
import { Storage, openStore } from '../services/workspace/storage.ts'
import { shotIndex, shotVersions, tableLookup } from '../src/core/shotLinks.ts'
import { seedCard, seedSchema, projectSeeds } from '../src/core/seed.ts'
import type { Entry } from '../src/core/types.ts'
import { material, materialSeed, shotSeed } from '../src/core/storyboard.ts'

test('cell patches preserve original formatting, quotes, BOM, CRLF and trailing line endings', () => {
  const text = '\uFEFF镜号,"画面",时长\r\n"001","云,雨\r\n山",6\r\n002,湖畔,9\r\n'
  const updated = patchCsv('镜头.csv', text, { row: 1, column: 1, values: [['"呼吸"\n日出,阳光'], ['夜空']] })
  assert.equal(updated, '\uFEFF镜号,"画面",时长\r\n"001","云,雨\r\n山",6\r\n002,"""呼吸""\n日出,阳光",9\r\n,夜空,\r\n')
  assert.equal(
    patchCsv('a.tsv', '名称\t画面\n011\t风景', { row: 0, column: 1, values: [['湖\t边'], ['雪山']] }),
    '名称\t画面\n011\t"湖\t边"\n\t雪山'
  )
  assert.deepEqual(parseCsv(patchCsv('a.csv', '名称\n镜头', { row: 0, column: 0, values: [['']] })).rows, [['']])
  assert.throws(() => patchCsv('a.csv', '名称,状态\n镜头', { row: 0, column: 0, values: [['x']] }))
  assert.throws(() => patchCsv('a.csv', '名称\n镜头', { row: 0, column: 0, values: [['x', 'overflow']] }))
  const block = [
    ['001', '镜头\n换行'],
    ['002', '"a"\t字'],
  ]
  assert.deepEqual(clipboardRows(copyRows(block)), block)
})
test('desktop writes serialize, preserve byte identity outside edits and respect concurrent file changes', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'csv-write-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const repo = new CsvRepository(() => root)
  const path = join(root, '分镜.csv')
  const raw = '\uFEFF镜号,画面\r\n001,"开始"\r\n'
  await fs.writeFile(path, raw)
  const snapshot = await repo.read(path)
  const edit = { row: 0, column: 1, values: [['新画面']] }
  const result = await Promise.allSettled([
    repo.edit(path, edit, snapshot.contentRevision!),
    repo.edit(path, edit, snapshot.contentRevision!),
  ])
  assert.deepEqual(
    result.map((r) => r.status),
    ['fulfilled', 'rejected']
  )
  assert.equal(await fs.readFile(path, 'utf8'), '\uFEFF镜号,画面\r\n001,新画面\r\n')
  await fs.writeFile(path, '镜号,画面\n001,外部修改')
  await assert.rejects(repo.edit(path, edit, snapshot.contentRevision!), /修改/)
  await fs.symlink(path, join(root, 'link.csv'))
  await assert.rejects(repo.edit(join(root, 'link.csv'), edit, (await repo.read(path)).contentRevision!), /原件/)
  assert.equal(await fs.readFile(path, 'utf8'), '镜号,画面\n001,外部修改')
  await fs.writeFile(path, Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
  assert.equal((await repo.read(path)).contentRevision, undefined)
})
test('cloud CSV write keeps metadata, account boundaries and revision conflict checks', () => {
  const db = openStore(':memory:')
  try {
    const a = new Storage(db, 'a'),
      b = new Storage(db, 'b')
    const result = a.createFile(CLOUD_ROOT, 'storyboard')
    assert.ok(result.ok)
    const before = a.readCsv(result.path)
    const id = a.list(CLOUD_ROOT).find((f) => f.path === result.path)?.id
    const edit = { row: 0, column: 1, values: [['晨光']] }
    const meta = a.saveSchema(result.path, { version: 1, columns: [{ name: '画面', type: 'text', width: 300 }] }, null)
    assert.ok(meta.ok)
    assert.equal(a.list(CLOUD_ROOT).find(f => f.id === id)?.csvRevision, meta.revision)
    assert.throws(() => b.editCsv(result.path, edit, before.contentRevision!))
    const revision = a.editCsv(result.path, edit, before.contentRevision!)
    assert.throws(() => a.editCsv(result.path, edit, before.contentRevision!), /修改/)
    assert.equal(a.list(CLOUD_ROOT).find((f) => f.path === result.path)?.id, id)
    const after = a.readCsv(result.path)
    assert.equal(after.data.rows[0][1], '晨光')
    assert.equal(after.revision, meta.revision)
    assert.equal(after.contentRevision, revision)
  } finally {
    db.close()
  }
})
test('shot recipe maps references, camera and duration, reserves unique names and never bills', () => {
  const data = parseCsv('镜号,画面,运镜,参考图,时长,成品\n001,构图参考@「图/风.png」,拉远,图/风.png|雪.png,7秒,旧.png')
  const columns = csvColumns(data, { version: 1, columns: [] })
  const row = { index: 0, cells: data.rows[0] }
  const paths = new Map([
    ['图/风.png', '目录/图/风.png'],
    ['雪.png', '目录/雪.png'],
  ])
  const seed = shotSeed('video', columns, row, paths, [{ name: '镜头-001.seed.json' }], true)
  assert.equal(seed.kind, 'video')
  assert.equal(seed.parameters.durationSeconds, 7)
  assert.equal(seed.outputName, '镜头-001-v2.mp4')
  assert.equal(seed.references.length, 2)
  assert.equal(seed.prompt, '构图参考@「目录/图/风.png」\n运镜 · 拉远\n参考 @「目录/雪.png」')
  const image = shotSeed('image', columns, row, paths, [], true)
  assert.ok(!image.prompt.includes('拉远'))
  assert.notEqual(image.seedId, seed.seedId)
  assert.throws(() => shotSeed('image', columns, row, new Map(), [], true), /找不到/)
  row.cells[4] = '4'
  assert.equal(shotSeed('video', columns, row, paths, [], true).parameters.durationSeconds, 4)
  row.cells[4] = '待定'
  assert.throws(() => shotSeed('video', columns, row, paths, [], true), /时长/)
})

test('recognizable headers are plain material until a preset is selected', () => {
  const data = parseCsv('编号,画面,时长,备注\n001,晨光,待定,保留空镜')
  const columns = csvColumns(data, { version: 1, columns: [] })
  const row = { index: 0, cells: data.rows[0] }
  const seed = shotSeed('video', columns, row, new Map(), [])
  assert.equal(seed.prompt, '001\n晨光\n待定\n保留空镜')
  assert.equal(seed.parameters.durationSeconds, 8)
  assert.throws(() => shotSeed('video', columns, row, new Map(), [], true), /时长/)
})

const table: Entry = { name: '灵感.tsv', path: '/灵感.tsv', kind: 'file', id: 'table-id', mtime: 1, size: 1 }
const revision = 'a'.repeat(64)
test('free picks ignore field roles and build a single editable recipe from arbitrary rows', () => {
  const data = parseCsv('名字,内容,时长,物件\n蓝色,纸船,2,海.png\n橘色,明天,55,火.png')
  const cols = csvColumns(data, { version: 1, columns: [] })
  const picks = [
    [1, 1],
    [0, 0],
    [1, 2],
    [0, 3],
    [0, 3],
  ].map(([r, c]) => material(r, cols[c], data.rows[r][c]))
  const paths = new Map([['海.png', '图/海.png']])
  const seed = materialSeed('video', picks, paths, [])
  assert.equal(seed.kind, 'video')
  assert.equal(seed.parameters.durationSeconds, 8)
  assert.equal(seed.prompt, '明天\n蓝色\n55\n参考 @「图/海.png」')
  assert.equal(seed.references.length, 1)
  assert.equal(seed.tableSource, undefined)
  const literal = materialSeed('image', [{ ...picks[3], image: false }], new Map(), [])
  assert.equal(literal.prompt, '海.png')
  assert.deepEqual(literal.references, [])
  assert.equal(
    shotSeed('video', cols, { index: 0, cells: data.rows[0] }, paths, [], false).prompt,
    '蓝色\n纸船\n2\n参考 @「图/海.png」'
  )
})
test('optional source metadata links a selection to every contributing row only at the original revision', () => {
  const data = parseCsv('甲,乙\n绿,海\n红,云')
  const cols = csvColumns(data, { version: 1, columns: [] })
  const index = shotIndex(cols, data.rows, revision)
  const picks = [material(1, cols[1], '云'), material(0, cols[0], '绿'), material(1, cols[0], '红')]
  const link = index.materials(table, picks)!
  assert.deepEqual(index.resolve(link), [1, 0])
  assert.deepEqual(shotIndex(cols, data.rows, 'b'.repeat(64)).resolve(link), [])
  const seed = materialSeed('image', picks, new Map(), [])
  seed.tableSource = link
  for (const name of ['../file.tsv', '/file.csv', 'secret.json', 'sub/f.csv'])
    assert.ok(!seedSchema.safeParse({ ...seed, tableSource: { ...link, table: name } }).success)
  const draft = { ...table, id: 'd', name: 'a.seed.json', path: '/a.seed.json', seed: seedCard(seed) }
  const result = { ...table, id: 'r', name: seed.outputName, path: '/' + seed.outputName, fileType: 'image' as const }
  assert.equal(shotVersions(table, [table, draft, result], index).versions.get(1)?.[0].result, undefined)
  draft.seed.result = result.name
  const versions = shotVersions(table, [table, draft, result], index).versions
  assert.equal(versions.get(0)?.[0].result, result)
  assert.equal(versions.get(1)?.[0].result, result)
  assert.deepEqual(projectSeeds([draft, result])[0].seedSlot?.tableSource, link)
})
test('unique row identifiers follow reordering, while duplicate and missing IDs never guess', () => {
  const data = parseCsv('镜号,备注\n01,山\n02,湖\n02,海')
  const cols = csvColumns(data, { version: 1, columns: [] })
  const index = shotIndex(cols, data.rows, revision)
  const first = index.link(table, 0)!,
    duplicate = index.link(table, 1)!
  assert.deepEqual(index.resolve(duplicate), [1])
  const next = shotIndex(cols, [...data.rows].reverse(), 'b'.repeat(64))
  assert.deepEqual(next.resolve(first), [2])
  assert.deepEqual(next.resolve(duplicate), [])
  assert.deepEqual(shotIndex(cols, [...data.rows, data.rows[0]], revision).resolve(first), [])
  const renamed = { ...table, name: '素材.csv', path: '/素材.csv' }
  const replacement = { ...table, id: 'other' }
  assert.equal(tableLookup([renamed, replacement])(first), renamed)
  assert.equal(tableLookup([replacement])(first), replacement)
})
