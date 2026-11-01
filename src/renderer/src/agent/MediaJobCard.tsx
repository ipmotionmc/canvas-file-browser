import type { MediaJobView } from '@core/media'
import { Icon } from '../ui/Icon'
import { viewAgentFile } from './actions'

export function MediaJobCard({job,cwd}:{job:MediaJobView;cwd:string}) {
  const complete=job.state==='succeeded', failed=job.state==='failed' || job.state==='interrupted'
  return <section className={'media-job-card '+(complete?'complete':failed?'failed':'working')} aria-label={job.kind==='image'?'图片生成任务':'视频生成任务'}>
    <header><span className="media-job-icon"><Icon name={complete?'check':failed?'close':'clock'} size={16}/></span><div><strong>{job.kind==='image'?'Nano Banana 2':'Seedance 2.0'}</strong><span>{job.phase}</span></div></header>
    {!complete && !failed && <div className="media-job-progress" role="progressbar" aria-label={job.phase}><i/></div>}
    <div className="media-job-output"><Icon name="file" size={13}/>{complete ? <button onClick={()=>void viewAgentFile({path:cwd.replace(/[\\/]+$/, '')+'/'+job.outputPath,name:job.outputPath.split('/').at(-1) ?? job.outputPath,kind:'added'})}>{job.outputPath}</button>:<span>{job.outputPath}</span>}</div>
    {job.references.length>0 && <small>参考素材 · {job.references.length} 项</small>}
    {job.error && <p>{job.error}</p>}
  </section>
}
