import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import '../../src/brand/favicon'
import './style.css'
if (['mac', 'windows'].includes(new URLSearchParams(location.search).get('download') ?? '')) {
  location.replace('./download/')
} else createRoot(document.getElementById('root')!).render(<App />)
