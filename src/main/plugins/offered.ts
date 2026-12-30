import type { Offered } from './offers'

/** Plugins from repositories of their own that can be installed from here. One without a key is not offered yet. */
export const offered: Offered[] = [{
  id: 'xinghan', name: '多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#4f6bed', project: '多维表格',
  origin: 'https://oss.zqyd.setbug.com/bohu/plugins/xinghan/',
  // tools/bohu-plugin/public.pem in the repository of Xinghan.
  publicKey: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVYBfUIhxHNGhMFkGLFD5PI6GzkTmrgLJfm6gXnoLtL0=
-----END PUBLIC KEY-----
`,
}]
