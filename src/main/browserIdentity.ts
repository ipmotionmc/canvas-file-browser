// The built-in browser is shown to sites as the Chrome it is built on. Sites
// such as Douyin read an unknown product token (the app's name, Electron) as an
// embedded or automated browser and refuse to sign in. Chrome itself sends only
// the major version, so a full build number would stand out too.
export function plainUserAgent(ua: string) {
  return ua
    .replace(/\(KHTML, like Gecko\).*? Chrome\//, '(KHTML, like Gecko) Chrome/')
    .replace(/ Electron\/\S+/, '')
    .replace(/ Chrome\/(\d+)[\d.]*/, ' Chrome/$1.0.0.0')
}

// One saved session for every window's tab: sign-ins and the site's device
// cookies outlive a restart, so a site keeps seeing the same browser.
export const BROWSER_PARTITION = 'persist:workspace-browser'
