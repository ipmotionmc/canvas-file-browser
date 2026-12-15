import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { ipviseFiles, readIpviseSelection, type IpAsset } from '@core/ipvise'
import type { IpExport, IpScope } from '@core/ipviseRoute'

export type ExportSource = {
  read: (node?: string) => Promise<unknown>
  check: () => void
  progress: (done: number, total: number) => void
}

function preview(value: unknown): IpAsset | undefined {
  if (!(value instanceof Uint8Array) || value.length < 12 || value.length > 32 * 1024 * 1024) return
  const tag = Buffer.from(value.subarray(0, 12)).toString('latin1')
  const extension = tag.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : tag.startsWith('\xff\xd8\xff') ? 'jpg' :
    tag.startsWith('RIFF') && tag.slice(8) === 'WEBP' ? 'webp' :
    tag.startsWith('RIFF') && tag.slice(8) === 'WAVE' ? 'wav' :
    /^GIF8[79]a/.test(tag) ? 'gif' : tag.startsWith('OggS') ? 'ogg' :
    tag.startsWith('ID3') ? 'mp3' :
    tag.startsWith('\x1a\x45\xdf\xa3') ? 'webm' :
    tag.slice(4, 8) !== 'ftyp' ? undefined :
    /^(avif|avis)$/.test(tag.slice(8)) ? 'avif' :
    tag.slice(8) === 'M4A ' ? 'm4a' : /^(isom|iso[2-9]|mp4[12]|avc1|dash)$/.test(tag.slice(8)) ? 'mp4' : undefined
  if (extension) return { bytes: value, extension }
}

export async function exportIpvise(
  project: string, scope: IpScope, chooseParent: (nodes: number, edges: number) => Promise<string | undefined>, source: ExportSource
): Promise<IpExport | null> {
  if (!/^[a-f0-9-]{36}$/i.test(project)) throw Error('无效项目')
  source.check()
  const raw = await source.read()
  if (typeof raw !== 'string') throw Error(scope === 'copied' ? '请先在当前项目中框选节点并复制' : '画布尚未就绪，请等待加载或复制节点后重试')
  const graph = readIpviseSelection(raw)
  source.check()
  const destination = await chooseParent(graph.nodes.length, graph.edges.length)
  if (!destination) return null
  source.check()
  const media = graph.nodes.filter(n => ['image','video','video_edit','upload','audio'].includes(n.type))
  const assets = new Map<string, IpAsset>()
  let next = 0, done = 0, bytes = 0
  let lastUpdate = 0
  const worker = async () => {
    while (next < media.length) {
      source.check()
      const node = media[next++]
      const asset = bytes < 128 * 1024 * 1024 ? preview(await source.read(node.clientId)) : undefined
      source.check()
      if (asset && bytes + asset.bytes.length <= 128 * 1024 * 1024) {
        bytes += asset.bytes.length
        assets.set(node.clientId, asset)
      }
      done++
      if (done === media.length || Date.now() - lastUpdate >= 100) {
        source.progress(done, media.length)
        lastUpdate = Date.now()
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  source.check()
  const { files, index } = ipviseFiles(project, scope, graph, assets)
  const ids = new Set(index.map(x => x.clientId))
  // Isolate partial exports from directory watches. Only publish a complete
  // tree and never merge into a user's existing folder.
  const tmp = await fs.mkdtemp(join(destination, '.ipvise-'))
  const path = join(destination, 'IPvise-' + project.slice(0,8) + '-' + tmp.slice(-6))
  try {
    for (const [relative, data] of files) {
      source.check()
      const file = join(tmp, relative)
      await fs.mkdir(dirname(file), {recursive:true, mode:0o700})
      await fs.writeFile(file, data, {flag:'wx', mode:0o600})
    }
    source.check()
    if (await fs.lstat(path).catch(e => { if (e.code !== 'ENOENT') throw e })) throw Error('导出目录重名')
    await fs.rename(tmp, path)
  } catch (error) {
    await fs.rm(tmp, {recursive:true, force:true})
    throw error
  }
  return { path, nodes: index.length, edges: graph.edges.length, previews: assets.size,
    notes: index.filter(n => n.content === 'note').length, drafts: index.filter(n => n.drafts.length).length,
    unresolved: graph.edges.filter(e => !ids.has(e.source)).length }
}
