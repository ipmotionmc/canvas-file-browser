import { imageSizeFromFile } from 'image-size/fromFile'
import type { MediaReference } from '../contracts'
import { MediaError } from '../files'

// Seedance 2.0 multimodal inputs. Check the original file without altering its
// composition or hash. https://docs.volcengine.com/docs/ark/video-generation-tutorial
export const referenceImageLimits = {
  minSide: 300,
  maxSide: 6000,
  minRatio: 0.4,
  maxRatio: 2.5,
} as const

export async function checkReferenceImages(refs: MediaReference[]) {
  const { minSide, maxSide, minRatio, maxRatio } = referenceImageLimits
  for (const ref of refs) {
    if (ref.kind !== 'image') continue
    const { width, height } = await imageSizeFromFile(ref.path).catch(() => {
      throw new MediaError(`读不到参考图「${ref.relativePath}」的尺寸，请检查图片或重新导出。未提交视频任务。`)
    })
    if (
      Math.min(width, height) < minSide ||
      Math.max(width, height) > maxSide ||
      width / height < minRatio ||
      width / height > maxRatio
    ) {
      throw new MediaError(
        `参考图「${ref.relativePath}」为 ${width}×${height}。生视频要求宽和高各为 ${minSide}–${maxSide} 像素，宽高比 ${minRatio}–${maxRatio}。请换用原图或重新构图。未提交视频任务。`
      )
    }
  }
}
