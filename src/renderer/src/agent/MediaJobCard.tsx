import { useT } from '../preferences/i18n'
import { Fragment, useState } from 'react'
import { seedHost } from '../sources/runtime'
import { toast } from '../ui/ops'
import { CircleAlert, LoaderCircle, RefreshCw, Sprout } from 'lucide-react'
import { jobActive, type MediaJobView } from '@core/media'
import { defaultModel, mediaModel } from '@core/mediaModels'
import { AgentFileRow } from './AgentFiles'
import { locateShot, previewAgentFile } from './actions'
import { mediaPath } from './timeline'
import { ImageGallery } from './ImageGallery'
import { AudioResult, fileUrl, MediaPending, PictureResult, shapeOf, VideoResult } from './MediaResult'

export function MediaJobCard({ jobs, cwd }: { jobs: MediaJobView[]; cwd: string }) {
  const tr = useT()
  const done = jobs.filter((job) => job.state === 'succeeded').length
  const active = jobs.filter(jobActive).length
  const failed = jobs.length - done - active
  const pictures = jobs.filter((job) => job.kind === 'image')
  const images = pictures.flatMap((job) => {
    const path = job.state === 'succeeded' && mediaPath(cwd, job.outputPath)
    return path ? [{ src: fileUrl(path), label: path.split(/[\\/]/).at(-1)!, path }] : []
  })
  const shapes = new Map(pictures.map((job) => [mediaPath(cwd, job.outputPath), shapeOf(job.aspectRatio)]))
  return (
    <section className="result-files generation-batch" aria-label={tr('素材生成')}>
      <header>
        <strong>{tr('素材生成')}</strong>
        <span role="status">
          {[done && tr('完成') + ' ' + done, active && tr('生成中') + ' ' + active, failed && tr('未完成') + ' ' + failed]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </header>
      <div className="result-list">
        {!!pictures.length && (
          <ImageGallery
            images={images}
            most={6}
            open={(path) => void previewAgentFile(path)}
            draw={({ path, label }, fail) => <PictureResult path={path!} name={label} shape={shapes.get(path!)} fail={fail} />}
            pending={pictures.filter(jobActive).map((job) => (
              <MediaPending key={job.jobId} kind="image" ratio={job.aspectRatio} />
            ))}
          />
        )}
        {[...pictures, ...jobs.filter((job) => job.kind !== 'image')].map((job) => (
          <Fragment key={job.jobId}>
            <Result job={job} cwd={cwd} />
            <MediaJobRow job={job} cwd={cwd} inline />
          </Fragment>
        ))}
      </div>
    </section>
  )
}

/** Pictures are shown together in the gallery. A clip or recording sits above its own row. */
function Result({ job, cwd }: { job: MediaJobView; cwd: string }) {
  if (job.kind === 'image') return null
  if (jobActive(job)) return <MediaPending kind={job.kind} ratio={job.aspectRatio} />
  const path = job.state === 'succeeded' && mediaPath(cwd, job.outputPath)
  if (!path) return null
  const name = path.split(/[\\/]/).at(-1)!
  return job.kind === 'video' ? <VideoResult path={path} name={name} ratio={job.aspectRatio} /> : <AudioResult path={path} name={name} />
}

export function MediaJobRow({
  job,
  cwd,
  label,
  paths,
  active,
  inline,
}: {
  job: MediaJobView
  cwd: string
  label?: string
  paths?: string[]
  active?: boolean
  /** The result is already shown above this row. */
  inline?: boolean
}) {
  const tr = useT()
  const [resuming, setResuming] = useState(false)
  async function resume() {
    setResuming(true)
    try {
      await seedHost.resume(job.jobId)
    } catch {
      toast(tr('暂时无法恢复查询，请检查原种子'), { kind: 'bad' })
    } finally {
      setResuming(false)
    }
  }
  const seed = mediaPath(cwd, job.seedPath)
  const complete = job.state === 'succeeded'
  const pending = jobActive(job)
  const name = job.outputPath.split(/[\\/]/).at(-1) || tr({ image: '图片', video: '视频', audio: '音频' }[job.kind])
  const path = complete ? mediaPath(cwd, job.outputPath) : seed
  return (
    <div data-phase={complete ? 'done' : pending ? 'pending' : 'error'} data-inline={(inline && (complete || pending)) || undefined}>
      <AgentFileRow
        active={active}
        locate={paths?.length ? () => void locateShot(paths) : undefined}
        path={path}
        name={complete || !seed ? name : seed.split(/[\\/]/).at(-1)!}
        caption={
          <>
            {pending ? <LoaderCircle className="step-spin" /> : !complete && <CircleAlert />}
            {label && (complete ? label : label + ' · ')}
            {complete
              ? !label && (mediaModel(job.model ?? '') ?? mediaModel(defaultModel[job.kind])!).label
              : job.phase || (pending ? tr('生成中') : tr('未完成'))}
            {job.references.length > 0 && ' · ' + job.references.length + ' 项参考'}
          </>
        }
        extra={
          job.resumable ? (
            <button
              className="result-action"
              title="恢复原任务查询，不会重复生成"
              aria-label={tr('恢复查询') + ' ' + name}
              disabled={resuming}
              onClick={() => void resume()}
            >
              <RefreshCw className={resuming ? 'step-spin' : undefined} size={15} />
            </button>
          ) : (
            complete &&
            seed && (
              <button
                className="result-action"
                title={tr('查看种子和提示词')}
                aria-label={tr('查看种子和提示词') + ' ' + name}
                onClick={() => void previewAgentFile(seed)}
              >
                <Sprout />
              </button>
            )
          )
        }
      />
      {job.error && <p role="alert">{job.error}</p>}
    </div>
  )
}
