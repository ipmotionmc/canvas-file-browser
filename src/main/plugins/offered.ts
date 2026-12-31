import type { Offered } from './offers'

/** Plugins from repositories of their own that can be installed from here. One without a key is not offered yet. */
export const offered: Offered[] = [{
  id: 'xinghan', name: '星汉多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#2f7cf6',
  origin: 'https://oss.zqyd.setbug.com/bohu/plugins/xinghan/',
  // apps/editor-web/src/assets/brand-mark.svg there.
  icon: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 100 100"><defs><path id="cell" d="M4 12C1.5 7.6 3 5 8 5H28C37 5 43.3 9.2 46.6 18.1Q47.2 19.9 46.8 22C44.3 36.6 38 43 25.2 46.3Q22.2 47.1 20.6 44.3Z"/><linearGradient id="azure" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#3d9bff"/><stop offset="1" stop-color="#2563f7"/></linearGradient><linearGradient id="cyan" x1=".76" y1="0" x2=".24" y2="1"><stop stop-color="#22e3f0"/><stop offset="1" stop-color="#00b2ff"/></linearGradient><linearGradient id="indigo" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#5a45f2"/><stop offset="1" stop-color="#3d1fc9"/></linearGradient><linearGradient id="blue" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#1f86ff"/><stop offset="1" stop-color="#2a44e6"/></linearGradient></defs><use xlink:href="#cell" fill="url(#azure)"/><use xlink:href="#cell" fill="url(#cyan)" transform="translate(100 0) scale(-1 1)"/><use xlink:href="#cell" fill="url(#indigo)" transform="translate(0 100) scale(1 -1)"/><use xlink:href="#cell" fill="url(#blue)" transform="rotate(180 50 50)"/></svg>`,
  // tools/bohu-plugin/public.pem in the repository of Xinghan.
  publicKey: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVYBfUIhxHNGhMFkGLFD5PI6GzkTmrgLJfm6gXnoLtL0=
-----END PUBLIC KEY-----
`,
}]
