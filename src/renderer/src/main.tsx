import { DesktopStart } from './preferences/Welcome'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import '../../brand/favicon'
import './styles.css'
import './windowResize.css'
import './agent/agent.css'
import './table/table.css'
import './workbench/workbench.css'
import './workbench/creative.css'
import './agent/conversation.css'
import './workbench/tasks.css'
import './workbench/workspaceHeader.css'
import './preferences/phone.css'
import './mobile/mobile.css'
import { desktop, native } from './sources/runtime'
import { CloudLogin } from './workbench/Cloud'

import { installPreferences } from './preferences/store'
import './preferences/theme.css'
import { installWindowFrame } from './windowFrame'

const disposePreferences = installPreferences()
installWindowFrame()
if (import.meta.hot) import.meta.hot.dispose(disposePreferences)
createRoot(document.getElementById('root')!).render(native ? <DesktopStart><App /></DesktopStart> : desktop ? <App /> : <CloudLogin><App /></CloudLogin>)
