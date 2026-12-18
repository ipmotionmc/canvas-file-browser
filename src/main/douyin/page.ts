import type { CaptureRow } from './files'
import type { CaptureKind } from '@core/douyin'

// Only rendered document content is read from the isolated preload.
export function inspectDouyin(kind: CaptureKind, scroll: boolean, first: boolean) {
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && !el.closest('[hidden],[aria-hidden="true"]')
  const all = (sel: string, scope: ParentNode = document) =>
    Array.from(scope.querySelectorAll<HTMLElement>(sel)).filter(visible)
  const read = (el: HTMLElement | undefined, max = 1500) =>
    (el?.innerText || el?.textContent || '').trim().slice(0, max)
  const url = location.href
  const rows: CaptureRow[] = []
  const result = (state: 'ok' | 'login' | 'verify' | 'download' | 'missing' | 'loading' | 'empty') => ({
    state,
    url,
    rows,
  })
  if (!['https://www.douyin.com', 'https://douyin.com'].includes(location.origin)) return result('missing')
  if (all('[data-e2e="verify-dialog"],iframe[src*="captcha"],#captcha_container').length)
    return result('verify')
  if (
    all('[data-e2e="login-modal"],[data-e2e="login-dialog"],#login-pannel,[role="dialog"] [class*="login"]')
      .length
  )
    return result('login')
  if (kind === 'download') {
    const button = all(
      '[data-e2e="video-download"],[data-e2e="download-video"],button[aria-label="下载视频"],[role="menuitem"],button'
    ).find(
      (e) =>
        !e.matches('[disabled],[aria-disabled="true"]') &&
        !e.closest('[data-e2e="comment-item"]') &&
        (['下载视频', '保存视频', '下载作品'].includes(read(e, 40)) ||
          e.getAttribute('aria-label') === '下载视频' ||
          e.matches('[data-e2e="video-download"],[data-e2e="download-video"]'))
    )
    if (button) {
      button.click()
      return result('download')
    }
    return result('missing')
  }
  let last: HTMLElement | undefined
  if (kind === 'works') {
    const list = all('[data-e2e="user-post-list"],[data-e2e="user-post-list-container"]')[0]
    // Recommendations and sidebar links outside the creator's post list are unrelated.
    if (!list) return result('missing')
    const links = all('a[href*="/video/"]', list)
    for (const link of links.slice(0, 1500)) {
      const href = new URL((link as HTMLAnchorElement).href, location.href)
      if (!['www.douyin.com', 'douyin.com'].includes(href.hostname)) continue
      const id = href.pathname.match(/^\/video\/(\d{6,24})\/?$/)?.[1]
      if (!id) continue
      const title = link.querySelector('img')?.alt || link.title || read(link, 300)
      rows.push({ key: id, values: [title.slice(0, 300), 'https://www.douyin.com/video/' + id] })
      last = link
    }
  } else {
    const items = all('[data-e2e="comment-item"],[data-e2e="comment-reply-item"],.comment-item')
    if (!items.length) {
      // A guest prompt for posting comments does not prevent reading them.
      const text = document.body?.innerText ?? ''
      if (/视频数据加载中|作品数据加载中/.test(text) || document.readyState === 'loading')
        return result('loading')
      if (/(?:登录后|请登录后)(?:才可|即可|可|才能)?查看(?:全部|更多)?评论/.test(text.replace(/\s/g, '')))
        return result('login')
      if (/(?:^|\n)(?:暂时没有评论|暂无评论|评论已关闭|该作品已关闭评论)(?:$|\n)/.test(text))
        return result('empty')
    }
    if (!items.length && first)
      all('[data-e2e="feed-comment-icon"],[data-e2e="video-comment-icon"]')[0]?.click()
    for (const item of items.slice(0, 1500)) {
      const find = (sel: string) =>
        all(sel, item).find(
          (e) => e.closest('[data-e2e="comment-item"],[data-e2e="comment-reply-item"],.comment-item') === item
        )
      const user = read(
        find('[data-e2e="comment-user-name"],[data-e2e="comment-user"],a[href*="/user/"]'),
        90
      )
      const body = find(
        '[data-e2e="comment-content"],[data-e2e="comment-text"],.comment-item-content,.comment-content,[class*="commentContent"],[class*="comment-item-content"]'
      )
      const lines = (item.innerText || '')
        .split(/\n/)
        .map((v) => v.trim())
        .filter(Boolean)
      const start = lines.findIndex((v) => user && v.includes(user))
      // The desktop page sometimes renders the date and count as unlabelled spans.
      // Only accept a count after the publication line so numbers in a comment stay text.
      const end = lines.findIndex(
        (v, i) =>
          i > start &&
          /^(?:\d+\s*(?:秒钟?|分钟|小时|天)前|刚刚|昨天|前天|\d{1,4}[-月/]\d{1,2})(?:[日./\d: -]*)?(?:[·•].*)?$/.test(
            v
          )
      )
      const text =
        read(body) ||
        (start >= 0 && end > start + 1
          ? lines
              .slice(start + 1, end)
              .filter((v) => !['作者', '置顶', '作者回复过', '...'].includes(v))
              .join('\n')
              .slice(0, 1500)
          : '')
      if (!text) continue
      const time =
        read(find('[data-e2e="comment-time"],.comment-time,time'), 90) ||
        (end >= 0 ? lines[end].slice(0, 90) : '')
      const likes =
        read(find('[data-e2e="comment-like-count"],[data-e2e="comment-like"],.comment-like'), 30) ||
        (end >= 0 && /^[\d,.]+[万亿]?$/.test(lines[end + 1] ?? '') ? lines[end + 1] : '')
      const key =
        item.getAttribute('data-comment-id') ||
        item.getAttribute('data-cid') ||
        JSON.stringify([user, text, time])
      rows.push({ key, values: [user, text, time, likes] })
      last = item
    }
  }
  if (scroll && last) {
    let box = last.parentElement
    while (
      box &&
      !(box.scrollHeight > box.clientHeight + 2 && /scroll|auto/.test(getComputedStyle(box).overflowY))
    )
      box = box.parentElement
    const target =
      box || (kind === 'works' || location.pathname.startsWith('/video/') ? document.scrollingElement : null)
    if (kind === 'comments') {
      const more = all('button,[role="button"]').find(
        (el) =>
          (el.getAttribute('aria-label') === '点击加载更多' || read(el, 20) === '加载更多评论') &&
          el.parentElement?.contains(last!)
      )
      more?.click()
    }
    if (target) target.scrollTop += Math.max(100, target.clientHeight * 0.8)
  }
  return result('ok')
}
