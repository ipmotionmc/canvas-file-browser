import React, { useEffect, useRef, useState } from 'react'
import { parseReplay, verifyResources, type ReplayBundle } from '../../src/core/operations'
import { Icon } from './icons'
import { CASES } from './cases'
import { Experience } from './player/ReplayExperience'

export function App() {
  const [bundle, setBundle] = useState<ReplayBundle | null>(null), [error, setError] = useState(''), [switching, setSwitching] = useState(false), [revision, setRevision] = useState(0)
  const request = useRef(0)
  const changeCase = async (id: string) => { const entry = CASES.find(c => c.id === id); if (!entry) return; const ticket = ++request.current; setSwitching(true); try { const response = await fetch(import.meta.env.BASE_URL + entry.file); if (!response.ok) throw new Error('案例未找到'); const next = parseReplay(await response.json()); await verifyResources(next.resources); if (ticket === request.current) { setBundle(next); setRevision(value => value + 1); setError(''); const url = new URL(location.href); url.searchParams.delete('replay'); url.searchParams.set('case', id); history.replaceState(null, '', url) } } catch (error) { if (ticket === request.current) setError(String(error)) } finally { if (ticket === request.current) setSwitching(false) } }
  useEffect(() => { let alive = true; const query = new URLSearchParams(location.search); const custom = query.get('replay'); const filename = custom && /^[A-Za-z0-9._-]+\.canvas-replay\.json$/.test(custom) ? custom : CASES.find(c => c.id === query.get('case'))?.file ?? CASES[0].file; void fetch(import.meta.env.BASE_URL + filename).then(r => { if (!r.ok) throw new Error('示例文件未找到'); return r.json() }).then(async value => { const parsed = parseReplay(value); await verifyResources(parsed.resources); if (alive) setBundle(parsed) }).catch(e => { if (alive) setError(String(e)) }); return () => { alive = false } }, [])
  return bundle ? <Experience key={bundle.id + '-' + revision} initialBundle={bundle} onCase={id => void changeCase(id)} switching={switching} loadError={error} /> : <div className="loading-screen"><Icon name="map" size={34} /><h1>素材画布</h1><p>{error || '正在准备一段可以探索的创作过程…'}</p>{error && <button onClick={() => location.reload()}>重新载入</button>}</div>
}
