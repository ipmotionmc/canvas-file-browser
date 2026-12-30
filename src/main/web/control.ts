import { randomUUID } from 'node:crypto'
import { nativeImage, type IpcMainEvent, type WebContents } from 'electron'
import type { PointerLook } from '@core/browser'
import { bounded } from '../browserTimeout'
import { keyEvent } from './keys'
import type { PageOperations } from './page'

export interface PageDialog { type: string; message: string; value?: string }
type Result<K extends keyof PageOperations> = Awaited<ReturnType<PageOperations[K]>>
interface Point { x: number; y: number }
interface FileNode { nodeId: number; backendNodeId: number; attributes?: string[]; children?: FileNode[]; shadowRoots?: FileNode[]; contentDocument?: FileNode }

const LONG_EDGE = 1400
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Drives one page with the browser's own input events. The debugger is attached only while the
 * agent works, so a page behaves as usual for the person the rest of the time. */
export class PageControl {
  dialog?: PageDialog
  /** Page pixels per pixel of the last screenshot the agent saw. */
  shotScale = 1
  /** The page is told it has another size than its panel, so only the page itself can draw a true picture. */
  resized = false
  /** How large the page is drawn. A simulated page larger than its panel is drawn smaller, and input counts on the panel. */
  drawn = 1
  private attached = false
  private chooser?: (backendNodeId: number) => void
  private dragged?: (data: unknown) => void
  private dialogOpened?: () => void

  constructor(readonly page: WebContents, private hidden: () => boolean, private look: () => PointerLook) {
    page.debugger.on('message', (_event, method, params) => {
      if (method === 'Page.javascriptDialogOpening') {
        this.dialog = { type: params.type, message: String(params.message).slice(0, 2000), ...(params.type === 'prompt' && { value: params.defaultPrompt }) }
        this.dialogOpened?.()
      } else if (method === 'Page.javascriptDialogClosed') this.dialog = undefined
      else if (method === 'Page.fileChooserOpened') this.chooser?.(params.backendNodeId)
      else if (method === 'Input.dragIntercepted') this.dragged?.(params.data)
    })
    page.debugger.on('detach', () => { this.attached = false; this.dialog = undefined })
  }

  get active() { return this.attached }

  async start() {
    if (this.attached) return
    this.page.debugger.attach('1.3')
    this.attached = true
    this.page.setBackgroundThrottling(false)
    try {
      await bounded(this.send('Page.enable'), AbortSignal.timeout(6000), 5000)
      await this.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    } catch (error) {
      await this.stop()
      throw error
    }
  }
  async stop() {
    if (!this.attached || this.page.isDestroyed()) return
    if (this.dialog) await this.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {})
    this.page.send('web:call', 'none', 'hidePointer', [])
    this.page.setBackgroundThrottling(true)
    if (this.page.debugger.isAttached()) this.page.debugger.detach()
    this.attached = false
  }
  send(method: string, params: Record<string, unknown> = {}) { return this.page.debugger.sendCommand(method, params) }

  /** Run one fixed operation in the page's isolated world. */
  async call<K extends keyof PageOperations>(name: K, args: Parameters<PageOperations[K]>, signal: AbortSignal, timeout = 8000): Promise<Result<K>> {
    signal.throwIfAborted()
    const { page } = this, token = randomUUID(), frame = page.mainFrame
    let receive!: (event: IpcMainEvent, id: string, result: { value?: Result<K>; error?: string }) => void
    const answer = new Promise<Result<K>>((resolve, reject) => {
      receive = (event, id, result) => {
        if (id !== token || event.senderFrame !== frame) return
        if (result?.error) reject(Error(result.error))
        else resolve(result?.value as Result<K>)
      }
      page.ipc.on('web:return', receive)
      page.send('web:call', token, name, args)
    })
    try { return await bounded(answer, signal, timeout) }
    finally { page.ipc.off('web:return', receive) }
  }

  /** A page that is not on screen, or lies under another window, has no frame until something asks for one,
   * and ignores input without it. */
  async wake() {
    await Promise.race([this.page.capturePage(undefined, { stayHidden: true }).catch(() => {}), wait(1500)])
  }

  /** Input waits for the page's handler. A dialog holds that up until it is answered, so stop waiting for it. */
  private async input(run: () => Promise<unknown>) {
    const opened = new Promise<void>(resolve => { this.dialogOpened = resolve })
    const done = run()
    done.catch(() => {})
    try { await Promise.race([done, opened]) } finally { this.dialogOpened = undefined }
  }
  private mouse(type: string, { x, y }: Point, extra: Record<string, unknown> = {}) {
    return this.send('Input.dispatchMouseEvent', { type, x: x * this.drawn, y: y * this.drawn, ...extra })
  }
  async point(to: Point, signal: AbortSignal) {
    await this.call('movePointer', [to.x, to.y, !this.hidden(), this.look()], signal)
    await this.mouse('mouseMoved', to)
  }
  /** `again` finds the target once more: a banner or picture that loads while the pointer travels moves everything below it. */
  async click(to: Point, signal: AbortSignal, { button = 'left', count = 1, again }: { button?: string; count?: number; again?: () => Promise<Point> } = {}) {
    await this.wake()
    await this.point(to, signal)
    for (let tries = 0; again && tries < 4; tries++) {
      const now = await again()
      const moved = Math.abs(now.x - to.x) > 2 || Math.abs(now.y - to.y) > 2
      to = now
      if (!moved) break
      await this.point(to, signal)
    }
    signal.throwIfAborted()
    this.page.send('web:call', 'none', 'pressPointer', [])
    await this.input(async () => {
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        await this.mouse('mousePressed', to, { button, clickCount })
        await this.mouse('mouseReleased', to, { button, clickCount })
      }
    })
  }
  async drag(from: Point, to: Point, signal: AbortSignal) {
    await this.wake()
    await this.point(from, signal)
    // A native drag belongs to the system. Take its data instead and drop it here.
    await this.send('Input.setInterceptDrags', { enabled: true })
    let data: unknown
    this.dragged = value => { data = value }
    try {
      await this.mouse('mousePressed', from, { button: 'left', clickCount: 1 })
      await this.call('movePointer', [to.x, to.y, !this.hidden(), this.look()], signal)
      const at = (part: number) => ({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part })
      for (let step = 1; step <= 12; step++) {
        if (data) break
        await this.mouse('mouseMoved', at(step / 12), { button: 'left', buttons: 1 })
        await wait(12)
      }
      if (!data) await wait(60)
      if (data) for (const type of ['dragEnter', 'dragOver', 'drop']) await this.send('Input.dispatchDragEvent', { type, x: to.x * this.drawn, y: to.y * this.drawn, data })
      await this.input(() => this.mouse('mouseReleased', to, { button: 'left', clickCount: 1 }))
    } finally {
      this.dragged = undefined
      await this.send('Input.setInterceptDrags', { enabled: false }).catch(() => {})
    }
  }
  async type(text: string) { await this.input(() => this.send('Input.insertText', { text })) }
  async press(keys: string) {
    const event = keyEvent(keys, process.platform === 'darwin')
    await this.input(async () => {
      await this.send('Input.dispatchKeyEvent', { type: event.text ? 'keyDown' : 'rawKeyDown', ...event })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event, text: undefined, commands: undefined })
    })
  }
  async answer(accept: boolean, text?: string) {
    if (!this.dialog) throw Error('当前没有网页弹窗')
    await this.send('Page.handleJavaScriptDialog', { accept, ...(text !== undefined && { promptText: text }) })
    this.dialog = undefined
  }

  /** Give files to a field, or to the chooser that a button opens. */
  async upload(ref: number, files: string[], signal: AbortSignal) {
    const target = await this.call('locate', [ref], signal)
    if (target.type === 'file') {
      const token = randomUUID()
      await this.call('markFile', [ref, token], signal)
      try {
        const find = (node: FileNode): FileNode | undefined => {
          if (node.attributes?.includes(token)) return node
          for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
            const found = find(child)
            if (found) return found
          }
        }
        const node = find((await this.send('DOM.getDocument', { depth: -1, pierce: true })).root)
        if (!node) throw Error('找不到文件输入框，请重新读取')
        await this.send('DOM.setFileInputFiles', { files, backendNodeId: node.backendNodeId })
      } finally { await this.call('markFile', [ref, null], signal).catch(() => {}) }
      return
    }
    await this.send('Page.setInterceptFileChooserDialog', { enabled: true })
    try {
      const chosen = new Promise<number>(resolve => { this.chooser = resolve })
      await this.click(target, signal, { again: () => this.call('locate', [ref], signal) })
      const backendNodeId = await bounded(chosen, signal, 5000).catch(() => { signal.throwIfAborted(); throw Error('点击后没有打开文件选择，请换一个上传入口') })
      await this.send('DOM.setFileInputFiles', { files, backendNodeId })
    } finally {
      this.chooser = undefined
      await this.send('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {})
    }
  }

  /** What the page looks like, in JPEG. Large pages shrink, and `shotScale` keeps coordinates exact. */
  async screenshot(signal: AbortSignal, full = false) {
    const { page } = this
    await this.call('hidePointer', [], signal)
    try {
      const { cssVisualViewport: view, cssContentSize: content } = await this.send('Page.getLayoutMetrics')
      let image, width: number = view.clientWidth
      const unavailable = () => { signal.throwIfAborted(); throw Error('窗口已最小化或隐藏，暂时无法截图，可改用 read') }
      if (!full && !this.resized) image = await bounded(page.capturePage(undefined, { stayHidden: true }), signal, 8000).catch(unavailable)
      else {
        const clip = full ? { x: 0, y: 0, width: Math.min(content.width, 2000), height: Math.min(content.height, 12000), scale: 1 } : undefined
        if (clip) width = clip.width
        const { data } = await bounded(this.send('Page.captureScreenshot', { format: 'jpeg', quality: 85, ...(clip && { clip, captureBeyondViewport: true }) }), signal, 10000).catch(unavailable)
        image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      }
      const size = image.getSize()
      if (!size.width || !size.height) throw Error('网页还没有画面，请稍后再试')
      const height = width * size.height / size.width
      const scale = Math.min(1, LONG_EDGE / (full ? width : Math.max(width, height)))
      const shot = image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
      if (!full) this.shotScale = 1 / scale
      return { data: shot.toJPEG(72), ...shot.getSize() }
    } finally { await this.call('showPointer', [], signal).catch(() => {}) }
  }

  async evaluate(script: string, signal: AbortSignal) {
    const { result, exceptionDetails } = await bounded(this.send('Runtime.evaluate', {
      expression: script, awaitPromise: true, returnByValue: true, userGesture: true, replMode: true, timeout: 10000,
    }), signal, 15000)
    if (exceptionDetails) throw Error(String(exceptionDetails.exception?.description ?? exceptionDetails.text).slice(0, 1500))
    return result.value === undefined ? String(result.description ?? 'undefined') : JSON.stringify(result.value) ?? 'undefined'
  }
}
