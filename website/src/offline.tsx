import { createRoot } from 'react-dom/client'
import { parseReplay } from '@core/operations'
import { mediaPath } from '@core/replay/limits'
import { Experience } from './player/ReplayExperience'
import './style.css'

// The offline builder has already verified the recording and copied its sidecars.
// Native media elements can seek local files without a server or a file:// fetch.
const bundle = parseReplay(JSON.parse(document.getElementById('recording')!.textContent!), {
  allowExternal: true,
})
createRoot(document.getElementById('root')!).render(
  <div className="site">
    <Experience
      initialBundle={bundle}
      start="play"
      offline
      chapterImages={JSON.parse(document.getElementById('chapter-images')!.textContent!)}
      onExit={() => location.reload()}
      media={{ url: (r) => mediaPath(r), save: async () => false }}
    />
  </div>
)
