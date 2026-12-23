import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MediaError } from '../files'
import type { MediaReference } from '../contracts'
import type { ReferenceStore } from '../storage'
import type { Gateway } from './transport'

const assetSchema = z.object({
  Result: z
    .object({ Id: z.string().optional(), Status: z.enum(['Processing', 'Active', 'Failed']).optional() })
    .optional(),
  ResponseMetadata: z.object({ Error: z.unknown().optional() }).optional(),
})
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function register(gateway: Gateway, path: string, url: string, ref: MediaReference) {
  const base = path + '?Version=2024-01-01&Action='
  const created = assetSchema.safeParse(
    await gateway.json(base + 'CreateAsset', {
      URL: url,
      AssetType: { image: 'Image', video: 'Video', audio: 'Audio' }[ref.kind],
      Name: 'canvas-' + randomUUID(),
    })
  )
  const id = created.success && !created.data.ResponseMetadata?.Error ? created.data.Result?.Id : undefined
  if (!id) throw new MediaError('参考素材登记失败')
  for (let count = 0; count < 90; count++) {
    const result = assetSchema.safeParse(await gateway.json(base + 'GetAsset', { Id: id }))
    if (!result.success || result.data.ResponseMetadata?.Error) throw new MediaError('参考素材状态无效')
    if (result.data.Result?.Status === 'Active') return 'asset://' + id
    if (result.data.Result?.Status === 'Failed') throw new MediaError('参考素材审核未通过')
    await pause(2000)
  }
  throw new MediaError('参考素材审核超时，尚未提交视频生成')
}

export async function stageAssets(
  gateway: Gateway,
  path: string,
  store: ReferenceStore | undefined,
  refs: MediaReference[],
  frames: boolean,
  progress: (phase: string) => void
) {
  if (!refs.length) return []
  const content: unknown[] = []
  if (!store) throw new MediaError('参考模式需要配置素材上传服务')
  const staged: { cleanup(): Promise<void> }[] = []
  try {
    for (const [index, ref] of refs.entries()) {
      progress(`上传并审核参考素材 ${index + 1}/${refs.length}`)
      const stagedRef = await store.stage(ref)
      staged.push(stagedRef)
      const asset = await register(gateway, path, stagedRef.url, ref)
      content.push({
        type: ref.kind + '_url',
        [ref.kind + '_url']: { url: asset },
        role: frames ? (index ? 'last_frame' : 'first_frame') : 'reference_' + ref.kind,
      })
    }
  } finally {
    // Active assets have ingested their files. Complete cleanup BEFORE the paid
    // submission, so slow storage cannot hold a newly acquired task ID in memory.
    await Promise.allSettled(staged.map((ref) => ref.cleanup()))
  }

  return content
}
