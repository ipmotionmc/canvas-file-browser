/** Native files, with minimal valid starting content. Extensions remain editable. */
export const FILE_TEMPLATES = [
  { id: 'text', label: '文本文档 (.txt)', name: '未命名.txt', content: '' },
  { id: 'markdown', label: 'Markdown 文档 (.md)', name: '未命名.md', content: '' },
  { id: 'storyboard', label: '分镜表 (.csv)', name: '分镜表.csv', content: '镜号,画面,参考图,运镜,时长,状态,台词\n001,,,,5,待创作,\n' },
  { id: 'csv', label: 'CSV 表格 (.csv)', name: '未命名.csv', content: '名称,描述\n' },
  { id: 'json', label: 'JSON 文件 (.json)', name: '未命名.json', content: '{}\n' },
  { id: 'javascript', label: 'JavaScript (.js)', name: '未命名.js', content: '' },
  { id: 'python', label: 'Python (.py)', name: '未命名.py', content: '' },
  { id: 'empty', label: '其他文件（自定义扩展名）…', name: '未命名', content: '' },
] as const
export type NewFileKind = typeof FILE_TEMPLATES[number]['id']
