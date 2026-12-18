import { browserInstructions, browserSpec, schema, type BrowserBridge } from '../douyin/agent'
import { webInstructions, webSchema, webSpec, type webBridge } from '../web/agent'

// Both providers expose the same host operations. Keep site-specific exports
// separate from the read-only page observer.
export type AgentBrowser = BrowserBridge & { web?: ReturnType<typeof webBridge> }

export function browserTools(browser?: AgentBrowser) {
  if (!browser) return []
  const douyin = { spec: browserSpec, shape: schema.shape, call: browser }
  if (!browser.web) return [douyin]
  return [douyin, { spec: webSpec, shape: webSchema.shape, call: browser.web }]
}

export function browserPrompt(browser?: AgentBrowser) {
  if (!browser) return ''
  return '\n\n' + browserInstructions + (browser.web ? '\n\n' + webInstructions : '')
}
