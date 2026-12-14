import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import './agent/agent.css'
import './table/table.css'
import './workbench/workbench.css'
import './workbench/creative.css'
import './agent/conversation.css'
import './workbench/tasks.css'
import './workbench/workspaceHeader.css'
import { desktop } from './sources/runtime'
import { CloudLogin } from './workbench/Cloud'

import { installPreferences } from './preferences/store'
import './preferences/theme.css'

const disposePreferences = installPreferences()
if (import.meta.hot) import.meta.hot.dispose(disposePreferences)
createRoot(document.getElementById('root')!).render(desktop ? <App /> : <CloudLogin><App /></CloudLogin>)
