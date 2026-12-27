import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanStrokes, readNotes, reviewPrompt, saveNotes, shotName, sortNotes, stamp } from '../src/renderer/src/ui/review.ts'

function memoryStorage() {
  const items = new Map<string, string>()
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), items }
}

test('a note shows its moment to the tenth of a second', () => {
  assert.equal(stamp(12.46), '00:12.4')
  assert.equal(stamp(0), '00:00.0')
  assert.equal(stamp(59.99), '00:59.9')
  assert.equal(stamp(65.2), '01:05.2')
  assert.equal(stamp(3723.5), '1:02:03.5')
  assert.equal(stamp(NaN), '00:00.0')
})

test('notes are kept per file, in the order they happen in the video', () => {
  const storage = memoryStorage()
  saveNotes(storage, '/p/a.mp4', [
    { id: 'b', t: 31, text: '字幕有错字' },
    { id: 'a', t: 12.4, text: '开头太慢' },
    { id: 'c', t: 31, text: '同一刻的第二条' },
    { id: 'd', t: 40, text: '   ' },
  ])
  assert.deepEqual(readNotes(storage, '/p/a.mp4').map(n => n.id), ['a', 'b', 'c'])
  assert.deepEqual(readNotes(storage, '/p/b.mp4'), [])
  // Emptying the list forgets the file.
  saveNotes(storage, '/p/a.mp4', [])
  assert.deepEqual(readNotes(storage, '/p/a.mp4'), [])
  assert.equal(storage.items.get('video-review-v1'), '{}')
})

test('broken storage reads as no notes', () => {
  const storage = memoryStorage()
  storage.setItem('video-review-v1', '{"/p/a.mp4":{"notes":[{"id":"x","t":"soon","text":"a"},null,{"id":"y","t":3,"text":"ok"}]}}')
  assert.deepEqual(readNotes(storage, '/p/a.mp4'), [{ id: 'y', t: 3, text: 'ok' }])
  storage.setItem('video-review-v1', 'not json')
  assert.deepEqual(readNotes(storage, '/p/a.mp4'), [])
})

test('the agent gets the video mention and every note at its moment', () => {
  const prompt = reviewPrompt('@「片头.mp4」', sortNotes([
    { id: '2', t: 65.2, text: '配乐换轻一点的' },
    { id: '1', t: 12.4, text: '开头太慢\n可以剪掉前两秒' },
    { id: '3', t: 31, text: '字幕有错字' },
  ]))
  assert.equal(prompt, [
    '审阅 @「片头.mp4」，共 3 条意见（时间点为视频中的位置），请逐条处理。',
    '1. 00:12.4 开头太慢',
    '   可以剪掉前两秒',
    '2. 00:31.0 字幕有错字',
    '3. 01:05.2 配乐换轻一点的',
  ].join('\n'))
})

test('each note can carry its screenshot, and drawn ones say the red lines are what was circled', () => {
  const notes = [
    { id: '1', t: 12.4, text: '开头太慢' },
    { id: '2', t: 31, text: '这里的字幕', strokes: [[0.1, 0.2, 0.3, 0.4]] },
  ]
  const prompt = reviewPrompt('@「片头.mp4」', notes, { '1': '@「片头 00-12.4.png」', '2': '@「片头 00-31.0.png」' })
  assert.equal(prompt, [
    '审阅 @「片头.mp4」，共 2 条意见（时间点为视频中的位置），请逐条处理。每条附当时画面的截图，截图中的红色笔迹是审阅时圈出的重点。',
    '1. 00:12.4 开头太慢',
    '   截图 @「片头 00-12.4.png」',
    '2. 00:31.0 这里的字幕',
    '   截图 @「片头 00-31.0.png」',
  ].join('\n'))
  assert.match(reviewPrompt('@「a.mp4」', [notes[0]], { '1': '@「a 00-12.4.png」' }), /每条附当时画面的截图。\n/)
  assert.equal(shotName('片头.final.mp4', 72.35), '片头.final 01-12.3.png')
})

test('drawings are kept with their note and anything off the picture is dropped', () => {
  const storage = memoryStorage()
  saveNotes(storage, '/p/a.mp4', [{ id: 'a', t: 1, text: '圈这里', strokes: [[0.123456, 0.5, 0.6, 0.7], [0.1, 1.2, 0.3, 0.4], [0.5], 'x' as never] }])
  assert.deepEqual(readNotes(storage, '/p/a.mp4'), [{ id: 'a', t: 1, text: '圈这里', strokes: [[0.1235, 0.5, 0.6, 0.7]] }])
  saveNotes(storage, '/p/a.mp4', [{ id: 'a', t: 1, text: '没画', strokes: [] }])
  assert.deepEqual(readNotes(storage, '/p/a.mp4'), [{ id: 'a', t: 1, text: '没画' }])
  assert.deepEqual(cleanStrokes(null), [])
})
