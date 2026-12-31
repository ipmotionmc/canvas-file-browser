import { useT } from '../preferences/i18n'
import { Captions, Film, ImageIcon, Images, MessageSquarePlus, Play, Share2, TextQuote } from 'lucide-react'
import { canReference } from '@core/seedSelection'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { canPlay } from '../canvas/playback'
import { desktop, native } from '../sources/runtime'
import { ShotLinkButton } from '../table/ShotResults'
import { canTranscribe } from '../ui/fileMenu'
import { dirOf, transcriptMenu } from '../ui/ops'
import { sendToConversation } from './agentReference'
import { composeMedia } from './composeMedia'
import { Price } from './MediaPrice'
import { canPublish } from '@core/works'
import { share } from '../works/share'

export type HistoryView = 'prompt' | 'references'

function ShareButton({ entry }: { entry: Entry }) {
  const tr = useT()
  return native && canPublish(entry) ? (
    <button title={tr('发布成链接，别人用浏览器就能打开')} aria-label={tr('分享')} onClick={() => void share(entry)}>
      <Share2 /><span>{tr('分享')}</span>
    </button>
  ) : null
}

/** What there is to do with a page. */
export function PageActions({ entry }: { entry: Entry }) {
  const tr = useT()
  return <>
    <ShareButton entry={entry} />
    <button className="send-to-agent" title="引用到当前会话" aria-label={tr('交给 Agent')} onClick={() => sendToConversation(entry)}><MessageSquarePlus /></button>
  </>
}

export function MediaActions({ entry, view, onHistory }: { entry: Entry; /** What is open below. */ view?: HistoryView; onHistory: (view: HistoryView) => void }) {
  const tr = useT()
  const count = entry.generationRefs?.length ?? 0
  const image = canReference('image', entry)
  const video = canReference('video', entry)
  const known = !!entry.seedSlot || !!count
  return (
    <>
      {canPlay(entry) && (
        <button title={'播放' + (entry.fileType === 'audio' ? tr('音频') : tr('视频'))} aria-label="播放" onClick={() => engine?.openPreview()}>
          <Play />
        </button>
      )}
      <button className={known ? 'asset-prompt' : ''} data-view="prompt" aria-pressed={view === 'prompt'}
        title={tr('查看提示词和参考')} onClick={() => onHistory('prompt')}>
        <TextQuote />
        {tr('提示词')}
      </button>
      {count > 0 && (
        <button data-view="references" aria-pressed={view === 'references'} title="查看当时的参考快照" aria-label={'查看参考快照，共 ' + count + ' 份'}
          onClick={() => onHistory('references')}>
          <Images /><span>{tr('参考')}</span><small>{count}</small>
        </button>
      )}
      {entry.seedSlot?.work && !entry.seedSlot.manual && (image || video || entry.fileType === 'audio') && <Price kind={entry.fileType as 'image' | 'video' | 'audio'} work={entry.seedSlot.work} />}
      <ShotLinkButton compact dir={dirOf(entry.path)} link={entry.seedSlot?.tableSource} seedId={entry.seedSlot?.seedId} />
      {(image || video) && <i aria-hidden="true" />}
      {image && (
        <button title="以此图为参考生成图片" aria-label={tr('生图')} onClick={() => composeMedia('image', [entry])}>
          <ImageIcon /><span>{tr('生图')}</span>
        </button>
      )}
      {video && (
        <button title="以此素材为参考生成视频" aria-label={entry.fileType === 'audio' ? '用于视频' : tr('生视频')}
          onClick={() => composeMedia('video', [entry])}>
          <Film /><span>{entry.fileType === 'audio' ? '用于视频' : tr('生视频')}</span>
        </button>
      )}
      {desktop && canTranscribe(entry) && (
        <button title={tr('把说的话转成文字稿和字幕')} aria-haspopup="menu" onClick={(event) => void transcriptMenu(entry, event.currentTarget)}>
          <Captions /><span>{tr('转文字')}</span>
        </button>
      )}
      <ShareButton entry={entry} />
      {(desktop || image) && (
        <button className="send-to-agent" title="引用到当前会话" aria-label={tr('交给 Agent')} onClick={() => sendToConversation(entry)}>
          <MessageSquarePlus />
        </button>
      )}
    </>
  )
}
