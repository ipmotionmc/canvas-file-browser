import { usePreferences } from '../preferences/store'

const labels = {
  plugins: ['插件', 'Plugins', '外掛'],
  stop: ['停止插件进程', 'Stop plugin processes', '停止外掛程序'],
  stopped: ['已手动停止。', 'Stopped by user.', '已手動停止。'],
  health: ['进程数、内存与 CPU 占用', 'Processes, memory and CPU usage', '程序數、記憶體與 CPU 用量'],
  draft: ['已保留本地草稿', 'Local draft retained', '已保留本機草稿'],
  reload: ['重新加载插件', 'Reload plugin', '重新載入外掛'],
  failed: ['插件未能启动或已停止，请重新加载或检查插件设置。', 'The plugin stopped. Reload it or check plugin settings.', '外掛已停止，請重新載入或檢查外掛設定。'],
  scan: ['重新扫描', 'Rescan', '重新掃描'],
  openFolder: ['作为普通文件夹打开', 'Open as folder', '以一般資料夾開啟'],
  native: ['使用内置查看器', 'Use built-in viewer', '使用內建檢視器'],
  resetViewers: ['恢复插件关联', 'Restore plugin associations', '還原外掛關聯'],
  install: ['安装或恢复', 'Install or restore', '安裝或還原'],
  export: ['导出', 'Export', '匯出'],
  remove: ['移到废纸篓', 'Move to Trash', '移到垃圾桶'],
  sample: ['打开示例', 'Open sample', '開啟範例'],
  badSample: ['示例文件缺失或已被其他插件接管。', 'Sample missing or handled by another plugin.', '範例檔案缺失或已被其他外掛接管。'],
  preview: ['动态预览', 'Dynamic preview', '動態預覽'],
  checked: ['插件检查', 'Package checks', '外掛檢查'],
  noChanges: ['没有发现新增或更改的插件包。', 'No new or modified packages found.', '沒有發現新增或變更的外掛。'],
  repair: ['将错误带入草稿', 'Add errors to draft', '將錯誤帶入草稿'],
  build: ['构建插件', 'Build a plugin', '建置外掛'],
  project: ['当前项目', 'This project', '目前專案'],
  user: ['本机用户', 'This user', '本機使用者'],
  example: ['内置示例', 'Examples', '內建範例'],
  enable: ['信任并启用', 'Trust and enable', '信任並啟用'],
  disable: ['停用', 'Disable', '停用'],
  close: ['关闭', 'Close', '關閉'],
  logic: ['独立逻辑进程', 'Isolated logic process', '獨立邏輯程序'],
  view: ['仅展示', 'View only', '僅顯示'],
  write: ['可请求保存工程标记文件', 'May request marker saves', '可要求儲存專案標記檔案'],
  folder: ['读取工程目录', 'Read project folder', '讀取專案目錄'],
  file: ['读取选中文件', 'Read selected file', '讀取所選檔案'],
  hint: ['请只启用可信代码。更改插件后重新扫描并启用。多个插件匹配时，按下方顺序使用首个已启用的插件。', 'Enable only code you trust. Rescan and approve updates. The first enabled match below wins.', '請只啟用可信程式碼。更新後重新掃描並啟用。使用下方首個符合且已啟用的外掛。'],
  error: ['操作失败，请重新扫描。', 'Operation failed. Rescan the packages.', '操作失敗，請重新掃描。'],
  builder: ['描述插件要打开的文件类型或工程目录，以及缩略图和标签页的样式…', 'Describe the file type or project folder, thumbnail and tab you want…', '描述外掛要開啟的檔案類型或專案目錄，以及縮圖和分頁的樣式…'],
} as const

export function usePluginText() {
  const locale = usePreferences(state => state.locale)
  return (key: keyof typeof labels) => labels[key][locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0]
}
