import { useT } from '../preferences/i18n'
import { useState } from 'react'
import { seedHost } from '../sources/runtime'
import { toast } from '../ui/ops'
import { CircleAlert, LoaderCircle, RefreshCw, Sprout } from 'lucide-react'
import { jobActive, type MediaJobView } from '@core/media'
import { AgentFileRow } from './AgentFiles'
import { locateShot, previewAgentFile } from './actions'
import { mediaPath } from './timeline'

export function MediaJobCard({ jobs, cwd }: { jobs: MediaJobView[]; cwd: string }) {
  const tr = useT()
  const done = jobs.filter((job) => job.state === 'succeeded').length
  const active = jobs.filter(jobActive).length
  const failed = jobs.length - done - active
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
        {jobs.map((job) => (
          <MediaJobRow key={job.jobId} job={job} cwd={cwd} />
        ))}
      </div>
    </section>
  )
}

export function MediaJobRow({
  job,
  cwd,
  label,
  paths,
  active,
}: {
  job: MediaJobView
  cwd: string
  label?: string
  paths?: string[]
  active?: boolean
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
  const name = job.outputPath.split(/[\\/]/).at(-1) || (job.kind === 'video' ? tr('视频') : tr('图片'))
  const path = complete ? mediaPath(cwd, job.outputPath) : seed
  return (
    <div data-phase={complete ? 'done' : pending ? 'pending' : 'error'}>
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
              ? !label && (job.kind === 'video' ? 'Seedance 2.0' : 'Nano Banana 2')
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
