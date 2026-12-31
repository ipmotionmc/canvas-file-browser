import { sizeText } from '../../src/core/works'

/** What someone's published works take up. Plain text, so its characters are not cut into the heading font. */
export function Space({ used, limit }: { used: number; limit: number }) {
  return (
    <div className="ac-media">
      <span>云盘空间</span>
      <b>{sizeText(used)} / {sizeText(limit)}</b>
      <small>{used > limit ? '已超出上限，删除一些作品后才能再发布' : '存放你分享的作品，删除作品就退回来'}</small>
    </div>
  )
}
