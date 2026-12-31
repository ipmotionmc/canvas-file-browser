import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { countVisit } from './analytics'
import '../../src/brand/favicon'
import './style.css'
if (['mac', 'windows'].includes(new URLSearchParams(location.search).get('download') ?? '')) {
  location.replace('./download/')
} else {
  countVisit('home')
  createRoot(document.getElementById('root')!).render(<App />)
}
