// Shared download coordinates. Only the release version may vary at runtime.
export const origin = 'https://oss.zqyd.setbug.com/bohu/beta/macos-arm64/'
export const validVersion = (v: unknown): v is string =>
  typeof v === 'string' && /^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(v)
export const installerName = (version: string) => 'Bohu-mac-' + version + '-arm64.dmg'
export function newer(v: string, installed: string): boolean {
  if (!validVersion(v) || !validVersion(installed)) return false
  const b = installed.split('.').map(Number)
  for (const [i, x] of v.split('.').map(Number).entries()) if (x !== b[i]) return x > b[i]
  return false
}
