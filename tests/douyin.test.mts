import { browserMessage } from '../src/core/browserStep.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { shareAddress, targetPage } from '../src/core/douyin.ts'
import { existingCommentsPrompt, skillPrompt } from '../src/core/skills.ts'
import { officialSkills as builtins } from './officialSkills.mts'
import { parseCsv } from '../src/core/csvTable.ts'
import { browserBridge } from '../src/main/douyin/agent.ts'
import { collectRows } from '../src/main/douyin/collect.ts'
import { bounded } from '../src/main/browserTimeout.ts'
import { Capture } from '../src/main/douyin/capture.ts'
import { SiteDownload, downloadAllowed } from '../src/main/douyin/download.ts'
import { captureCsv, publishCapture } from '../src/main/douyin/files.ts'
import { inspectDouyin } from '../src/main/douyin/page.ts'

const url = 'https://www.douyin.com/video/7718311826370399514'
const target = targetPage(url)!
const profile = 'https://www.douyin.com/user/example123'
const short = 'https://v.douyin.com/lN2fpoFHBJs/'
const row = { key: '1', values: ['小青', '=SUM(1,2)\n"测试"', '周一', '3'] }
const signal = new AbortController().signal
async function sandbox(t: import('node:test').TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-capture-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}

test('skills recognize pasted share text, exact websites and individual works', () => {
  assert.equal(shareAddress('2.56 复制打开抖音，看看【作品】 ' + short + ' EhB:/ 05/17'), short)
  assert.deepEqual(targetPage(profile + '?modal_id=' + target.id), target)
  assert.equal(targetPage(profile)?.kind, 'profile')
  for (const address of [
    'http://www.douyin.com/video/123456',
    'https://a@www.douyin.com/video/123456',
    'https://www.douyin.com.example.com/video/123456',
    'https://www.douyin.com:999/video/123456',
    'https://www.douyin.com/video/a/b',
  ])
    assert.equal(targetPage(address), null)
  assert.equal(new Set(builtins.map((s) => s.id)).size, builtins.length)
  assert.ok(skillPrompt(builtins.find((s) => s.capture === 'comments')!, url, 31).includes('31'))
})

test('isolated page script extracts visible comments and work links without executing page content', () => {
  const el = (innerText: string) => ({
    innerText,
    getClientRects: () => [{}],
    closest: () => null,
    getAttribute: () => null,
  })
  const item = {
    ...el(''),
    querySelectorAll: (sel: string) => {
      const text = sel.includes('comment-user')
        ? '小青'
        : sel.includes('comment-content')
          ? '不错'
          : sel.includes('comment-time')
            ? '周一'
            : '1'
      return [{ ...el(text), closest: (s: string) => (s.includes('comment-item') ? item : null) }]
    },
  }
  const link = { ...el('作品'), href: url, querySelector: () => null }
  const document = {
    querySelectorAll: (s: string) =>
      s.startsWith('[data-e2e="comment-item"]')
        ? [item]
        : s.includes('user-post-list')
          ? [{ ...el(''), querySelectorAll: () => [link] }]
          : [],
  }
  function read(kind: string, href: string) {
    return runInNewContext('(' + inspectDouyin.toString() + ')(kind,false,false)', {
      location: new URL(href),
      document,
      kind,
      URL,
    })
  }
  assert.equal(read('comments', url).rows[0].values.join('|'), '小青|不错|周一|1')
  item.innerText = '小青\n123\n19小时前·广东\n49\n回复'
  const query = item.querySelectorAll
  item.querySelectorAll = (s) => (s.includes('comment-user') ? query(s) : [])
  assert.equal(read('comments', url).rows[0].values.join('|'), '小青|123|19小时前·广东|49')
  assert.equal(read('works', profile).rows[0].values[1], url)
  assert.equal(read('comments', 'https://example.org').rows.length, 0)
})

test('scroll collection deduplicates and stops at the limit, login, verification or route change', async () => {
  let calls = 0
  const rows = await collectRows(
    target,
    2,
    async () => ({
      url,
      state: 'ok',
      rows: calls++ ? [row, { ...row, key: '2' }, { ...row, key: '3' }] : [row],
    }),
    signal,
    () => {},
    0
  )
  assert.equal(calls, 2)
  assert.deepEqual(
    rows.map((r) => r.key),
    ['1', '2']
  )
  for (const state of ['login', 'verify'] as const)
    await assert.rejects(
      collectRows(
        target,
        3,
        async () => ({ url, state, rows: [] }),
        signal,
        () => {},
        0
      ),
      /验证|登录/
    )
  await assert.rejects(
    collectRows(
      target,
      10,
      async () => ({ url: url + '1', state: 'ok', rows: [row] }),
      signal,
      () => {},
      0
    ),
    /切换/
  )
  await assert.rejects(
    collectRows(
      target,
      10,
      async () => ({ url, state: 'ok', rows: [] }),
      signal,
      () => {},
      0
    ),
    /未读取/
  )
})

test('Agent and UI share capture, neutralize CSV formulas and never overwrite the same work', async (t) => {
  const root = await sandbox(t)
  const progress: string[] = []
  const capture = new Capture(
    () => root,
    new SiteDownload(new EventEmitter() as any),
    (s) => progress.push(s.message)
  )
  const page = {
    isDestroyed: () => false,
    getURL: () => url,
    ipc: new EventEmitter(),
    mainFrame: {},
    send(_channel: string, token: string) {
      page.ipc.emit('capture:result', { senderFrame: {} }, token, null)
      page.ipc.emit('capture:result', { senderFrame: page.mainFrame }, token, {
        url,
        state: 'ok',
        rows: [row],
      })
    },
  } as any
  const tool = browserBridge(
    async (request, dir, signal) => {
      assert.ok(request.kind !== 'open')
      return capture.run(page, request, dir, signal)
    },
    root,
    signal
  )
  const answer = await tool({ kind: 'comments', limit: 1, url })
  assert.ok(answer.success, answer.text)
  const path = JSON.parse(answer.text).outputPath
  assert.equal(path, '抖音-' + target.id + '/评论.csv')
  const csv = parseCsv(await fs.readFile(join(root, path), 'utf8'))
  assert.equal(csv.rows[0][1], "'" + row.values[1])
  assert.equal(csv.rows[0][4], url)
  const again = await capture.run(page, { kind: 'comments', limit: 1 })
  assert.equal(again.file.name, '评论 (2).csv')
  assert.match(progress.at(-1)!, /已保存 1/)
  assert.equal((await tool({ kind: 'comments', limit: 0 })).success, false)
  assert.equal((await tool({ kind: 'download', url: 'https://example.org/' })).success, false)
})

test('stop and timeout release an unresponsive page without writing output', async (t) => {
  const root = await sandbox(t)
  const cap = new Capture(
    () => root,
    new SiteDownload(new EventEmitter() as any),
    () => {}
  )
  const stuck = new Promise(() => {})
  const page = {
    getURL: () => url,
    isDestroyed: () => false,
    ipc: new EventEmitter(),
    send: () => cap.stop(),
  } as any
  const run = cap.run(page, { kind: 'comments' })
  await assert.rejects(run, /停止/)
  assert.equal(page.ipc.listenerCount('capture:result'), 0)
  await assert.rejects(bounded(stuck, signal, 4), /超时/)
  assert.equal(cap.busy, false)
  assert.deepEqual(await fs.readdir(root), [])
})

test('symlinked collection directories and invalid video content are refused', async (t) => {
  const root = await sandbox(t)
  const other = await sandbox(t)
  await fs.symlink(other, join(root, '抖音-' + target.id))
  await assert.rejects(
    publishCapture(root, target, captureCsv(target, [row]), () => {}),
    /符号链接/
  )
  assert.deepEqual(await fs.readdir(other), [])
  const tempPath = join(root, 'source')
  await fs.writeFile(tempPath, '<html>access denied</html>')
  await assert.rejects(
    publishCapture(root, target, { tempPath }, () => {}),
    /MP4/
  )
})

test('missing download button returns control to the Agent without waiting for a click', { timeout: 2000 }, async (t) => {
  const root = await sandbox(t)
  const capture = new Capture(() => root, new SiteDownload(new EventEmitter() as any), () => {})
  const page = {
    getURL: () => url,
    isDestroyed: () => false,
    ipc: new EventEmitter(),
    mainFrame: {},
    send(_channel: string, token: string) {
      page.ipc.emit('capture:result', { senderFrame: page.mainFrame }, token, { url, state: 'missing', rows: [] })
    },
  } as any
  const tool = browserBridge(async (request, cwd, signal, report) => {
    assert.equal(request.kind, 'download')
    return capture.run(page, request, cwd, signal, report)
  }, root, signal)
  const result = await tool({ kind: 'download', url })
  assert.equal(result.success, false)
  assert.match(result.text, /其他工具/)
  assert.equal(capture.busy, false)
  assert.deepEqual(await fs.readdir(root), [])
})

test('only an armed download from this work and tab can publish a video', async (t) => {
  const root = await sandbox(t)
  const session = new EventEmitter()
  const download = new SiteDownload(session as any)
  const page = { getURL: () => url, isDestroyed: () => false } as any
  let denied = 0,
    destination = ''
  const emit = (sender: any) => {
    const item = Object.assign(new EventEmitter(), {
      getURL: () => 'https://v1.douyinvod.com/example.mp4',
      getFilename: () => '../../unexpected.mp4',
      getTotalBytes: () => 32,
      setSavePath: (p: string) => {
        destination = p
      },
    })
    session.emit('will-download', { preventDefault: () => denied++ }, item, sender)
    return item
  }
  assert.ok(!downloadAllowed('https://douyin.com.other.example/a.mp4'))
  emit(page)
  const file = await download.save(
    page,
    target,
    root,
    async () => {
      emit({})
      const item = emit(page)
      emit(page)
      await fs.writeFile(
        destination,
        Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(20)])
      )
      item.emit('done', {}, 'completed')
      return { state: 'download', url, rows: [] }
    },
    signal,
    () => {},
    () => {}
  )
  emit(page)
  assert.equal(denied, 4)
  assert.equal(file.path, join(root, '抖音-' + target.id, '视频.mp4'))
  assert.equal(file.fileType, 'video')
  await assert.rejects(fs.stat(destination))
})

test('research skill guides the agent through acquisition, evidence and file delivery', () => {
  const prompt = skillPrompt(builtins.find((s) => s.id === 'research')!, profile, 42, 6)
  for (const fragment of [
    profile,
    'research',
    '6 部作品',
    '42 条评论',
    '证据编号',
    '分镜.csv',
    '选题.csv',
    '评论洞察.md',
  ])
    assert.ok(prompt.includes(fragment))
  assert.equal(skillPrompt(builtins.find((s) => s.id === 'plan')!, '', 1), existingCommentsPrompt)
})

test('research tool drives one visible tab serially and exports correctly attributed, anonymized comments', async (t) => {
  const root = await sandbox(t)
  const progress: string[] = []
  const capture = new Capture(
    () => root,
    new SiteDownload(new EventEmitter() as any),
    (s) => progress.push(s.message)
  )
  const videos = [url, url + '2']
  let current = profile
  const visited: string[] = []
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getURL: () => current,
    ipc: new EventEmitter(),
    mainFrame: {},
    loadURL(next: string) {
      visited.push(next)
      current = next
      page.emit('dom-ready')
      return new Promise<void>(() => {})
    },
    send(_channel: string, token: string, expected: string, kind: string) {
      assert.equal(expected, current)
      const rows = kind === 'works' ? videos.map((v, i) => ({ key: v, values: ['=标题' + i, v] })) : [row]
      page.ipc.emit('capture:result', { senderFrame: page.mainFrame }, token, {
        url: current,
        state: 'ok',
        rows,
      })
    },
  })
  const tool = browserBridge(
    async (request, dir, signal) => {
      assert.ok(request.kind !== 'open')
      return capture.run(page as any, request, dir, signal)
    },
    root,
    signal
  )
  assert.equal((await tool({ kind: 'research', url: profile, workLimit: 11 })).success, false)
  const answer = await tool({ kind: 'research', url: profile, workLimit: 2, limit: 1 })
  assert.ok(answer.success, answer.text)
  assert.deepEqual(visited, videos)
  assert.equal(page.listenerCount('dom-ready'), 0)
  assert.equal(page.ipc.listenerCount('capture:result'), 0)
  const result = JSON.parse(answer.text)
  assert.equal(result.count, 2)
  assert.equal(result.source, profile)
  assert.equal(result.outputPath, '评论调研/评论样本.csv')
  const csv = parseCsv(await fs.readFile(join(root, result.outputPath), 'utf8'))
  assert.deepEqual(
    csv.rows.map((r) => r[0]),
    ['V1-001', 'V2-001']
  )
  assert.deepEqual(
    csv.rows.map((r) => r[5]),
    videos
  )
  assert.equal(csv.rows[0][1], "'=标题0")
  assert.equal(csv.rows[0][2], "'" + row.values[1])
  assert.ok(!csv.rows.flat().includes('小青'))
  assert.ok(progress.some((p) => p.includes('作品 2 / 2')))
})

test('research skips duplicates, unrelated hosts and empty pages, and stops at verification', async () => {
  const { researchProfile } = await import('../src/main/douyin/research.ts')
  const { EmptyPage, InteractionRequired } = await import('../src/main/douyin/collect.ts')
  const videos = [url, url + '2', url + '3', url + '4']
  const visited: string[] = []
  const result = await researchProfile(
    targetPage(profile)!,
    4,
    10,
    async (source) => {
      if (source.kind === 'profile')
        return ['https://example.com/video/123456', url, ...videos].map((v) => ({
          key: v,
          values: ['标题', v],
        }))
      if (source.url === videos[1]) throw new EmptyPage('empty')
      if (source.url === videos[2]) throw new InteractionRequired('请验证')
      return [row]
    },
    async (v) => {
      visited.push(v.url)
    },
    () => {},
    signal
  )
  assert.deepEqual(visited, videos.slice(0, 3))
  assert.equal(result.interrupted, true)
  assert.equal(result.count, 1)
  assert.match(result.note, /未读取到评论.*请验证/)
  const controller = new AbortController()
  await assert.rejects(
    researchProfile(
      targetPage(profile)!,
      2,
      10,
      async (source) => {
        if (source.kind === 'profile') return videos.map((v) => ({ key: v, values: ['标题', v] }))
        controller.abort()
        return [row]
      },
      async () => {},
      () => {},
      controller.signal
    ),
    { name: 'AbortError' }
  )
})

test('slow video hydration has a separate budget and never implies a login requirement', async () => {
  let calls = 0
  const events: string[] = []
  const rows = await collectRows(
    target,
    1,
    async (_, scroll, first) => {
      assert.equal(first, true)
      assert.equal(scroll, false)
      if (++calls <= 55) return { state: 'loading', url, rows: [] }
      return { state: 'ok', url, rows: [row] }
    },
    signal,
    (message) => events.push(message),
    0
  )
  assert.equal(calls, 56)
  assert.equal(rows.length, 1)
  assert.equal(events.length, 2)
  assert.ok(events.every((m) => !m.includes('登录')))
  await assert.rejects(
    collectRows(
      target,
      1,
      async () => ({ state: 'empty', url, rows: [] }),
      signal,
      () => {},
      0
    ),
    /暂无可见评论/
  )
  await assert.rejects(
    collectRows(
      target,
      1,
      async () => ({ state: 'loading', url, rows: [] }),
      signal,
      () => {},
      0
    ),
    /作品加载超时/
  )
})

test('posting gate allows guest reading, separate from explicit comment reading gate', () => {
  const read = (innerText: string) =>
    runInNewContext('(' + inspectDouyin.toString() + ')("comments",false,true)', {
      location: new URL(url),
      document: { querySelectorAll: () => [], body: { innerText }, readyState: 'complete' },
      URL,
    }).state
  assert.equal(read('视频数据加载中'), 'loading')
  assert.equal(read('全部评论\n请先 登录 后发表评论'), 'ok')
  assert.equal(read('全部评论\n登录后 查看全部评论'), 'login')
  assert.equal(read('全部评论\n暂无评论'), 'empty')
})

test('browser updates stay on one row without keeping the share text or duplicate progress updates', async () => {
  const updates: any[] = []
  const run = browserBridge(
    async (_request, dir, _signal, progress) => {
      progress?.('已读取 5 / 20 条')
      progress?.('已读取 5 / 20 条')
      return {
        file: { name: '评论.csv', path: join(dir, '评论.csv'), kind: 'file' } as any,
        count: 5,
        note: '已保存 5 条评论',
        source: url,
      }
    },
    '/project',
    signal,
    (id, step) => updates.push({ id, ...step })
  )
  const result = await run({ kind: 'comments', url: '分享给你 ' + url })
  assert.ok(result.success)
  assert.equal(new Set(updates.map((u) => u.id)).size, 1)
  assert.deepEqual(
    updates.map((u) => u.state),
    ['running', 'running', 'completed']
  )
  assert.equal(updates.at(-1).browserStep.file.path, '/project/评论.csv')
  assert.ok(!JSON.stringify(updates).includes('分享给你'))
})

test('prior browser results can reopen their original export without accepting arbitrary paths', () => {
  const tool = (outputPath: string) => ({
    role: 'tool' as const,
    id: 'turn:media-call-exec-1',
    state: 'completed' as const,
    at: 123,
    title: 'douyin_workspace',
    text: JSON.stringify({ outputPath, note: '已保存 20 条评论' }),
  })
  const input = tool('抖音-7718311826370399514/评论 (2).csv')
  const step = browserMessage(input, '/project/')
  assert.equal(step?.browserStep?.file?.path, '/project/抖音-7718311826370399514/评论 (2).csv')
  assert.equal(step?.text, '已保存 20 条评论')
  assert.equal(input.title, 'douyin_workspace')
  assert.equal(browserMessage({ ...input, role: 'assistant' }, '/project'), undefined)
  for (const path of [
    '../评论.csv',
    '/抖音-123456/评论.csv',
    '抖音-123456/../评论.csv',
    '抖音-123456/评论.mp4',
  ])
    assert.equal(browserMessage(tool(path), '/project'), undefined)
})

test('windows sharing the browser session answer only their own tab, and orphan downloads are refused', () => {
  const session = new EventEmitter()
  const mine = {}, theirs = {}, stray = {}
  const accepted: object[] = []
  const a = new SiteDownload(session as any, (_item, from) => (accepted.push(from), true), (from) => from === mine)
  const b = new SiteDownload(session as any, () => false, (from) => from === theirs)
  const fire = (from: object) => {
    let denied = 0
    session.emit('will-download', { preventDefault: () => denied++ }, {}, from)
    return denied
  }
  assert.equal(fire(mine), 0, 'the other window must not cancel this tab\'s armed download')
  assert.ok(fire(theirs) > 0)
  assert.ok(fire(stray) > 0)
  assert.deepEqual(accepted, [mine])
  a.detach()
  b.detach()
  assert.equal(session.listenerCount('will-download'), 0)
})
