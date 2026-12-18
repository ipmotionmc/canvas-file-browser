import { MessageChannelMain, type WebContents } from 'electron'
import { ready, requestSchema, replySchema, bounded } from '@core/pluginWire'

// Both guests receive only a private port. The main process owns deadlines,
// validates the wire format and retires both renderers on a wedged call.
export function supervise(view: WebContents, logic: WebContents, fail: (reason: string) => void) {
  const ui = new MessageChannelMain()
  const worker = new MessageChannelMain()
  const deadlines = new Map<number, NodeJS.Timeout>()
  let connected = false, closed = false
  const startup = setTimeout(() => fail('Logic connection timed out'), 10000)
  const reject = (id: number, error: string) => ui.port1.postMessage({ type: 'error', id, error })
  const finish = (id: number) => {
    clearTimeout(deadlines.get(id))
    deadlines.delete(id)
  }
  ui.port1.on('message', ({ data }) => {
    if (closed) return
    const call = requestSchema.safeParse(data)
    if (!call.success || !connected) return fail('Invalid logic request')
    const { id } = call.data
    if (call.data.type === 'cancel') {
      if (deadlines.has(id)) worker.port1.postMessage(call.data)
      return
    }
    if (deadlines.has(id)) return fail('Duplicate logic request')
    if (deadlines.size >= 8 || !bounded(call.data)) return reject(id, 'Logic request exceeds budget')
    deadlines.set(id, setTimeout(() => fail('Logic execution timed out'), 15000))
    worker.port1.postMessage(call.data)
  })
  worker.port1.on('message', ({ data }) => {
    if (closed) return
    if (!connected) {
      if (!ready.safeParse(data).success) return fail('Missing logic entry point')
      connected = true
      clearTimeout(startup)
      view.postMessage('plugin:port', null, [ui.port2])
      return
    }
    const result = replySchema.safeParse(data)
    if (!result.success) return fail('Invalid logic reply')
    const { id, type } = result.data
    if (!deadlines.has(id)) return
    if (type !== 'progress') finish(id)
    if (!bounded(result.data)) return reject(id, 'Logic response exceeds budget')
    ui.port1.postMessage(result.data)
  })
  for (const port of [ui.port1, worker.port1]) {
    port.on('close', () => { if (!closed) fail('Logic channel closed') })
    port.start()
  }
  logic.postMessage('plugin:port', null, [worker.port2])
  return () => {
    closed = true
    clearTimeout(startup)
    for (const id of deadlines.keys()) finish(id)
    ui.port1.close()
    worker.port1.close()
    if (!connected) ui.port2.close()
  }
}
