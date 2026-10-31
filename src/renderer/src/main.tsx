import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import './agent/agent.css'
import './table/table.css'

createRoot(document.getElementById('root')!).render(<App />)
