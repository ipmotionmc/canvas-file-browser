/** Chooses media of the project, where the editor would open the system's file dialog. */
import { projectFile } from './workspace'
declare const bohu: any
const words: Record<string, string[]> = { 'video/*': ['video'], 'audio/*': ['audio'], 'image/*': ['image'] }
export async function pick(options: any = {}): Promise<any[]> {
  const kinds = [...new Set((options.types ?? []).flatMap((t: any) => Object.keys(t.accept ?? {})).flatMap((k: string) => words[k] ?? []))]
  if (!kinds.length) throw new DOMException('不支持选择这种文件', 'AbortError')
  // The picture of another film is not material for this one.
  const files = (await bohu.project.media(kinds)).filter((f: any) => !/\.cut\/thumbnail\.jpg$/i.test(f.path))
  const dialog = document.createElement('dialog')
  dialog.className = 'bohu-picker'
  dialog.innerHTML = '<header><input type="search" placeholder="搜索项目里的素材" aria-label="搜索项目里的素材"><button type="button" value="">取消</button><button type="button" value="ok" disabled>添加</button></header><div role="listbox" aria-multiselectable="true"></div>'
  const [search] = dialog.getElementsByTagName('input'), [cancel, ok] = dialog.getElementsByTagName('button'), list = dialog.querySelector('div')!, chosen = new Map<string, any>()
  const draw = () => {
    const words = search.value.trim().toLowerCase()
    list.replaceChildren(...files.filter((f: any) => f.path.toLowerCase().includes(words)).slice(0, 400).map((f: any) => {
      const item = document.createElement('button'), picture = document.createElement('i'), name = document.createElement('span')
      item.type = 'button'; item.role = 'option'; item.title = f.path.slice(8); item.ariaSelected = String(chosen.has(f.path))
      if (f.type !== 'audio') picture.style.backgroundImage = `url("${bohu.thumb(f.path)}")`; else picture.textContent = '♪'
      name.textContent = f.name
      item.append(picture, name)
      item.onclick = () => { chosen.has(f.path) ? chosen.delete(f.path) : (options.multiple === false && chosen.clear(), chosen.set(f.path, f)); ok.disabled = !chosen.size; ok.textContent = chosen.size > 1 ? `添加 ${chosen.size} 个` : '添加'; for (const b of list.children as any) b.ariaSelected = String(chosen.has('project:' + b.title)) }
      item.ondblclick = () => { chosen.clear(); chosen.set(f.path, f); dialog.close('ok') }
      return item
    }))
    if (!list.children.length) list.textContent = files.length ? '没有匹配的素材' : '项目里还没有可用的素材'
  }
  search.oninput = draw
  cancel.onclick = () => dialog.close('')
  ok.onclick = () => dialog.close('ok')
  draw()
  document.body.append(dialog)
  dialog.showModal()
  await new Promise((done) => dialog.addEventListener('close', done, { once: true }))
  dialog.remove()
  if (dialog.returnValue !== 'ok' || !chosen.size) throw new DOMException('已取消', 'AbortError')
  return [...chosen.values()].map((f) => projectFile(f.path, f.mtime, f.size))
}
