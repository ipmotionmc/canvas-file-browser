import { browserInstructions, browserSpec, schema, type BrowserBridge } from '../douyin/agent'
import { webInstructions, webSchema, webSpec, type webBridge } from '../web/agent'

// Both providers expose the same host operations. Site-specific exports stay
// separate from the general browser.
export type AgentBrowser = BrowserBridge & { web?: ReturnType<typeof webBridge>; /** Any page, without the exports of a certain site. */ general?: true }

export function browserTools(browser?: AgentBrowser) {
  if (!browser) return []
  const douyin = { spec: browserSpec, shape: schema.shape, call: browser }
  if (!browser.web) return [douyin]
  return [...(browser.general ? [] : [douyin]), { spec: webSpec, shape: webSchema.shape, call: browser.web }]
}

export function browserPrompt(browser?: AgentBrowser) {
  if (!browser) return ''
  return (browser.general ? '' : '\n\n' + browserInstructions) + (browser.web ? '\n\n' + webInstructions : '')
}
