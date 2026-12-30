import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { AgentMessage, AgentSession } from '../src/core/agent.ts'
import { handover, requestTooLarge } from '../src/core/handover.ts'
import { claudeInput, codexInput } from '../src/main/agents/imageInput.ts'
import { turned } from '../src/main/agents/pictureBytes.ts'

const failed = (error: string, status: AgentSession['status'] = 'failed') => requestTooLarge({ status, error })

test('a request refused for its size is told from other failures', () => {
  assert.ok(failed('unexpected status 413 Payload Too Large: <html>\r\n<head><title>413 Request Entity Too Large</title></head>'))
  assert.ok(failed('API Error: 413 {"type":"error","error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}'))
  assert.ok(failed('Request too large (max 32MB). Double press esc to go back and try with a smaller file.'))
  assert.ok(!failed('unexpected status 413 Payload Too Large', 'completed'))
  for (const other of ['', 'unexpected status 502 Bad Gateway', 'prompt is too long: 413000 tokens', '已生成 413 张图']) assert.ok(!failed(other), other)
})

test('a new conversation starts from the words of the old one', () => {
  let at = 0
  const say = (role: AgentMessage['role'], text: string, more: Partial<AgentMessage> = {}) => ({ id: String(at), at: at++, role, text, ...more })
  const picture = { path: '/p/a.png', name: 'a.png', kind: 'file' as const }
  const draft = handover({ title: '快进 $& 人生', messages: [
    say('user', '把这个剧本做成一分钟的短片', { references: [picture] }), say('assistant', '好的，先写分镜。'), say('tool', 'x'.repeat(5000)),
    say('user', '第二场改成夜景，灯光暗一些'), say('assistant', '第二场已经改好，下一步做第三场。'),
    say('user', '继续'), say('user', '第二场改成夜景，灯光暗一些'), say('user', '下一步'),
  ] })
  assert.match(draft.text, /「快进 \$& 人生」/)
  assert.match(draft.text, /最开始的要求：\n把这个剧本做成一分钟的短片/)
  assert.match(draft.text, /后来的要求：\n- 第二场改成夜景，灯光暗一些\n\n/)
  assert.match(draft.text, /上次的回复：\n第二场已经改好/)
  assert.match(draft.text, /现在要做：\n下一步$/)
  assert.doesNotMatch(draft.text, /xxx|- 继续/)
  assert.deepEqual(draft.references, [], 'the pictures of earlier messages are left behind')
  const long = handover({ title: 't', messages: [say('user', '长'.repeat(5000)), say('assistant', '答'.repeat(9000)), say('user', '接着做第三场的画面')] })
  assert.ok(long.text.length < 4000)
})

test('a smaller copy goes out under the path of the original', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cfb-shrink-')), big = join(dir, 'big.png'), small = join(dir, 'small.png'), broken = join(dir, 'broken.png')
  try {
    for (const file of [big, small, broken]) await writeFile(file, 'png')
    const refs = [big, small, broken].map(path => ({ path, name: '图', kind: 'file' as const }))
    const shrink = async (path: string) => {
      if (path === broken) throw Error('cannot decode')
      return path === big ? { data: Buffer.from('jpg'), mime: 'image/jpeg' as const } : undefined
    }
    assert.deepEqual((await codexInput('看图', refs, shrink)).slice(1), [
      { type: 'text', text: '图片 ' + big, text_elements: [] },
      { type: 'image', url: 'data:image/jpeg;base64,' + Buffer.from('jpg').toString('base64') },
      { type: 'localImage', path: small }, { type: 'localImage', path: broken },
    ])
    const sources = (await claudeInput('看图', refs, shrink)).slice(1).map(part => 'source' in part && [part.source.media_type, Buffer.from(part.source.data, 'base64').toString()])
    assert.deepEqual(sources, [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/png', 'png']])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a photo that is to be shown turned is recognized', () => {
  const photo = (orientation: number, little: boolean) => {
    const tiff = Buffer.alloc(26), u16 = (v: number, at: number) => little ? tiff.writeUInt16LE(v, at) : tiff.writeUInt16BE(v, at)
    tiff.write(little ? 'II' : 'MM', 0, 'latin1'); u16(42, 2); little ? tiff.writeUInt32LE(8, 4) : tiff.writeUInt32BE(8, 4)
    u16(1, 8); u16(0x0112, 10); u16(3, 12); u16(orientation, 18)
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]), head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xe1, 0, 0])
    head.writeUInt16BE(body.length + 2, 10)
    return Buffer.concat([head, body, Buffer.from([0xff, 0xda, 0, 2])])
  }
  for (const little of [true, false]) { assert.ok(turned(photo(6, little))); assert.ok(!turned(photo(1, little))) }
  assert.ok(!turned(photo(6, true).subarray(0, 20)))
  assert.ok(!turned(Buffer.from([0x89, 0x50]))); assert.ok(!turned(Buffer.alloc(0)))
})
