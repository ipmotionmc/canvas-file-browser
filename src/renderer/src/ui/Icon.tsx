import type { CSSProperties } from 'react'

const paths = {
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16',
  gallery: 'M3 3h7v11H3zM14 3h7v6h-7zM14 13h7v8h-7zM3 18h7v3H3z',
  map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2V5zm6-2v16m6-14v16',
  folder: 'M3 7V5a1 1 0 011-1h5l2 3h9a1 1 0 011 1v11a1 1 0 01-1 1H4a1 1 0 01-1-1V7z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  up: 'M12 19V5m-6 6l6-6 6 6',
  back: 'M19 12H5m7-7l-7 7 7 7',
  forward: 'M5 12h14m-7-7l7 7-7 7',
  fit: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  refresh: 'M20 7a9 9 0 10.5 9M20 3v5h-5',
  path: 'M8 5L3 12l5 7m8-14l5 7-5 7M14 3l-4 18',
  settings: 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6M9 15v6',
  help: 'M9 8a3 3 0 116 0c0 2-3 2-3 4m0 4v.1M22 12a10 10 0 11-20 0 10 10 0 0120 0',
  info: 'M12 11v6m0-10v.1M22 12a10 10 0 11-20 0 10 10 0 0120 0',
  close: 'M6 6l12 12M6 18L18 6',
  file: 'M14 2H5v20h14V7l-5-5zm0 0v5h5M8 12h8M8 16h5',
  copy: 'M8 8h12v13H8V8zm8-4V2H3v14h2',
  open: 'M14 3h7v7m0-7L10 14M10 3H3v18h18v-7',
  chevron: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  chat: 'M5 4h14a2 2 0 012 2v11a2 2 0 01-2 2H8l-5 3V6a2 2 0 012-2zM7 9h10M7 13h6',
  sidebar: 'M3 4h18v16H3zM15 4v16',
  spark: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z',
  check: 'M5 12l4 4L19 6',
  clock: 'M12 3a9 9 0 110 18 9 9 0 010-18zM12 7v5l3 2',
} as const

export function Icon({ name, size = 18, style }: { name: keyof typeof paths; size?: number; style?: CSSProperties }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}><path d={paths[name]} /></svg>
}
