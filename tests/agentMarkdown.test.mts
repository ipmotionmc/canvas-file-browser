import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdown, tableCells, answerPreview } from '../src/renderer/src/agent/markdown.ts'

test('storyboard cells stay in their columns even when shots omit values', () => {
  const text = '|镜头|时间|动作|\n|---|---|---|\n|1| |推近|\n||5s||\n3||移\\|摇'
  const table = markdown.parse(text).topNode.getChild('Table')!
  const rows = table.getChildren('TableRow').map(row =>
    tableCells(row).map(c => c ? text.slice(c.from, c.to) : ''))
  assert.deepEqual(rows, [['1', '', '推近'], ['', '5s', ''], ['3', '', '移\\|摇']])
})

test('session list shows readable text without Markdown headings and destinations', () => {
  assert.equal(answerPreview('### 清晨湖畔\n\n用 **缓慢推进** 突出[小船](boat.png)。'), '清晨湖畔 用 缓慢推进 突出小船。')
})
