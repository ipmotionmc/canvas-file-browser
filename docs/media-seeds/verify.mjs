// Standalone checks for the proposal. No provider calls, workspace scans or disk database.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const ajv = new Ajv({ strict: true })
addFormats(ajv)
const validate = ajv.compile(JSON.parse(read('./seed.schema.json')))
const [image, video, audio] = ['湖畔清晨', '雾中穿行', '林间风声'].map(name => {
  const seed = JSON.parse(read('./examples/' + name + '.seed.json'))
  assert.ok(validate(seed), JSON.stringify(validate.errors))
  return seed
})
for (const path of ['../other.png', '/root.png', 'https://example.org/a.png', 'C:/a.png', 'a/../b.png', 'a//b.png']) {
  assert.equal(validate({ ...image, references: [{ path, kind: 'image' }] }), false)
}
for (const invalid of [
  { ...image, autoRun: true }, { ...image, state: 'succeeded' }, { ...image, prompt: '   ' },
  { ...image, outputName: '../result.png' }, { ...image, references: [video.references[1]] },
  { ...video, references: [video.references[1]] }, { ...video, references: [] },
  { ...video, parameters: { ...video.parameters, mode: 'text' } },
  { ...video, parameters: { ...video.parameters, durationSeconds: 16 } },
  { ...video, references: Array(10).fill(video.references[0]) },
  { ...video, references: [{ ...video.references[0], expectedHash: 'sha256:bad' }] },
  { ...audio, model: 'seedance-2.0' }
]) assert.equal(validate(invalid), false)

const db = new DatabaseSync(':memory:')
db.exec(read('./index.sql'))
const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const addJob = db.prepare('INSERT INTO generation VALUES (?,?,?,?,NULL,?,?,?)')
const addAsset = db.prepare('INSERT INTO generation_asset VALUES (?,?,?,?,?,?,?,?,?,?)')
const place = db.prepare('INSERT OR REPLACE INTO file_location VALUES (?,?,?,?,?,?)')
const lookup = db.prepare(`
  SELECT g.job_id, g.frozen_input ->> '$.prompt' AS prompt
  FROM file_location l JOIN generation_asset a ON l.scope=a.scope AND l.digest=a.digest
  JOIN generation g ON a.scope=g.scope AND a.job_id=g.job_id
  WHERE l.scope=? AND l.relative_path=? AND a.direction='output'
  ORDER BY g.submitted_ms DESC
`)
const output = Buffer.from('sample output bytes')
const digest = hash(output)
const record = (scope, job, intent, seed, time) => {
  const input = JSON.stringify(seed)
  addJob.run(scope, job, seed.seedId, intent, hash(input), input, time)
  addAsset.run(scope, job, 'output', 0, 'video', digest, seed.outputName, 'primary', output.length, 'video/mp4')
}
record('alice/show', 'a', 'intent1', video, 1)
record('alice/show', 'b', 'intent2', { ...video, prompt: '另一种运镜' }, 2)
record('bob/show', 'c', 'intent1', { ...video, prompt: '其他账号的提示词' }, 3)
assert.throws(() => record('alice/show', 'd', 'intent1', video, 4), /UNIQUE/)
const scope = 'alice/show'
place.run(scope, '镜头.mp4', 'id1', 'revision1', digest, 10)
db.prepare('UPDATE file_location SET relative_path=? WHERE scope=? AND entry_id=?').run('改名.mp4', scope, 'id1')
place.run(scope, '副本.mp4', 'id2', 'revision2', digest, 11)
assert.deepEqual(lookup.all(scope, '改名.mp4').map(row => row.prompt), ['另一种运镜', video.prompt])
assert.equal(lookup.all(scope, '副本.mp4').length, 2)
place.run(scope, '改名.mp4', 'id1', 'revision3', hash('different bytes'), 12)
assert.equal(lookup.all(scope, '改名.mp4').length, 0)
assert.equal(lookup.all(scope, '副本.mp4').length, 2)
addAsset.run(scope, 'b', 'input', 0, 'audio', hash('wind'), '风.wav', 'ambience', 4, 'audio/wav')
assert.equal(db.prepare("SELECT job_id FROM generation_asset WHERE scope=? AND digest=? AND direction='input'")
  .get(scope, hash('wind')).job_id, 'b')
db.close()
console.log('Media seed proposal checks passed (JSON Schema and in-memory SQLite).')
