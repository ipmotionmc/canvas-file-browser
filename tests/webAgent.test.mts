import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webBridge, webSchema, type WebStep } from '../src/main/web/agent.ts'
import { webBrowser, type Tab, type TabHost, type WebTask } from '../src/main/web/browse.ts'
import { downloadName } from '../src/main/web/downloads.ts'
import { placeFile, safeName, uploadFiles } from '../src/main/web/files.ts'
import { keyEvent } from '../src/main/web/keys.ts'

const signal = new AbortController().signal

test('steps name the element and site, never what was typed, and pictures reach the agent', async () => {
  const steps: WebStep[] = []
  const task: WebTask = async request => ({
    data: { tab: 1 }, url: 'https://shop.example/pay?token=abc', target: '收件人',
    ...(request.action === 'screenshot' && { image: Buffer.from('jpeg') }),
  })
  const tool = webBridge(task, '/project', signal, {}, (_id, step) => steps.push(step))
  assert.ok((await tool({ action: 'type', ref: 3, text: '私人地址' })).success)
  assert.equal(steps.at(-1)?.title, '在网页输入 · 收件人')
  assert.equal(steps.at(-1)?.text, 'shop.example')
  assert.ok(!JSON.stringify(steps).includes('私人地址'))
  assert.equal((await tool({ action: 'screenshot' })).image, Buffer.from('jpeg').toString('base64'))
  assert.ok(steps.at(-1)?.image)
  const saved = webBridge(async () => ({ data: { savedTo: join('/project', '素材', 'a.png') }, file: { path: '/project/素材/a.png', name: 'a.png' } }),
    '/project', signal, {}, (_id, step) => steps.push(step))
  assert.equal(JSON.parse((await saved({ action: 'download', ref: 1 })).text).savedTo, join('素材', 'a.png'))
  assert.equal(steps.at(-1)?.file?.name, 'a.png')
})

test('unknown fields and failures come back as readable text', async () => {
  const steps: WebStep[] = []
  const tool = webBridge(async () => { throw Error('元素 9 已不在页面上') }, '/project', signal, {}, (_id, step) => steps.push(step))
  const bad = await tool({ action: 'read', selector: '#x' })
  assert.equal(bad.success, false)
  assert.match(bad.text, /参数无效/)
  const { step, ...answer } = await tool({ action: 'click', ref: 9 })
  assert.deepEqual(answer, { success: false, text: '元素 9 已不在页面上' }); assert.match(step!, /^web-/)
  assert.equal(steps.at(-1)?.state, 'failed')
  assert.ok(webSchema.safeParse({ action: 'open', url: 'http://localhost:3000' }).success)
})

function fakeHost() {
  let next = 1, front: Tab | undefined
  const tabs: Tab[] = [], calls: string[] = []
  const make = (url = '', background = false) => {
    let address = url
    const tab = {
      id: next++, logs: [], error: '', background, hidden: () => tab !== front, resize: async () => {},
      page: { getURL: () => address, getTitle: () => address, isDestroyed: () => false, isLoadingMainFrame: () => false, once() {}, off() {},
        loadURL: async (to: string) => { address = to } },
      control: { shotScale: 1, start: async () => {}, wake: async () => {}, call: async (name: string) => { calls.push(tab.id + ' ' + name); return { title: address } } },
    } as unknown as Tab
    tabs.push(tab)
    return tab
  }
  const host: TabHost = {
    tabs: () => tabs, active: () => front, create: background => make('', background),
    select: tab => { front = tab; tab.background = false }, close: tab => { tabs.splice(tabs.indexOf(tab), 1) },
    downloads: { state: [] } as unknown as TabHost['downloads'],
  }
  return { host, tabs, make, front: () => front, show: (tab: Tab) => { front = tab } }
}

test('a conversation works in its own tab and leaves the page the user opened alone', async () => {
  const world = fakeHost()
  const mine = world.make('https://mail.example/')
  world.show(mine)
  const run = webBrowser(world.host), first = {}, second = {}
  const context = (session: object) => ({ session, cwd: '/project', signal })
  await run({ action: 'open', url: 'https://a.example/' }, context(first))
  assert.equal(mine.page.getURL(), 'https://mail.example/')
  assert.equal(world.front()?.id, 2)
  await run({ action: 'open', url: 'https://b.example/', background: true }, context(second))
  assert.equal(world.front()?.id, 2)
  // Later pages stay in the background until someone asks to see them.
  await run({ action: 'open', url: 'https://c.example/' }, context(second))
  assert.equal(world.tabs.length, 3)
  assert.equal(world.front()?.id, 2)
  assert.equal((await run({ action: 'read' }, context(first))).url, 'https://a.example/')
  assert.equal((await run({ action: 'read' }, context(second))).url, 'https://c.example/')
  await run({ action: 'show' }, context(second))
  assert.equal(world.front()?.id, 3)
  // Pointing at a tab reads the user's page as well.
  assert.equal((await run({ action: 'read', tab: 1 }, context(first))).url, 'https://mail.example/')
  await assert.rejects(run({ action: 'read', tab: 99 }, context(first)), /不存在/)
  for (const url of ['file:///etc/hosts', 'javascript:void(0)', 'https://a:b@example.org/'])
    await assert.rejects(run({ action: 'open', url }, context(first)), /HTTP/)
})

test('keys map to the platform and letters keep their case', () => {
  assert.deepEqual(keyEvent('Mod+A', true), { modifiers: 4, key: 'a', windowsVirtualKeyCode: 65, code: 'KeyA', text: undefined, commands: ['selectAll'] })
  assert.equal(keyEvent('Mod+A', false).modifiers, 2)
  assert.equal(keyEvent('Shift+Tab', true).modifiers, 8)
  assert.equal(keyEvent('Enter', true).text, '\r')
  assert.equal(keyEvent('+', true).key, '+')
  assert.throws(() => keyEvent('Hyper+Q', true), /按键/)
})

test('web files get safe unique names inside the project and uploads never leave it', async t => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'web-files-')))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = join(base, 'project')
  await fs.mkdir(root)
  await fs.writeFile(join(base, 'secret.txt'), 'x')
  await fs.writeFile(join(root, 'a.png'), 'a')
  await fs.symlink(join(base, 'secret.txt'), join(root, 'link.txt'))
  assert.equal(safeName('../../a:b?.png'), 'a b.png')
  assert.equal(safeName('CON.txt'), '_CON.txt')
  assert.equal(downloadName('海报', 'x', 'image/png'), '海报.png')
  assert.equal(downloadName(undefined, 'photo', 'image/jpeg; charset=x'), 'photo.jpg')
  assert.equal((await placeFile(root, '下载', 'x.txt', Buffer.from('1'))).name, 'x.txt')
  assert.equal((await placeFile(root, '下载', 'x.txt', { path: join(root, 'a.png') })).name, 'x (2).txt')
  await assert.rejects(placeFile(root, '../out', 'x', Buffer.from('')), /当前项目/)
  await assert.rejects(placeFile(root, base, 'x', Buffer.from('')), /当前项目/)
  assert.deepEqual(await uploadFiles(root, ['a.png']), [join(root, 'a.png')])
  for (const file of ['../secret.txt', 'link.txt', join(base, 'secret.txt')]) await assert.rejects(uploadFiles(root, [file]), /当前项目/)
  await assert.rejects(uploadFiles(root, ['missing.png']), /找不到/)
})
