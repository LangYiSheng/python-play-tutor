import { createRoot } from 'react-dom/client'
import App from '@/App'
import { Toaster } from '@/components/ui/toast'
import { setToken } from '@/lib/api'
import { installTransport } from './service.mjs'
import { read, update } from './store'
import { importDrafts } from './library.mjs'
import { Preview } from './preview'
import '@/styles.css'
import './workflow.css'
import './inbox.css'

installTransport(
  read,
  (body) => {
    let result
    update((db) => {
      result = importDrafts(db, body)
    })
    return result
  },
  update,
)
setToken('local-question-preview')
if (['/teacher/', '/teacher', '/'].includes(location.pathname))
  history.replaceState(null, '', '/teacher/courseware?course=7&chapter=5')
document.title = '教师工作台 · 命题流程预览'
createRoot(document.getElementById('root')).render(
  <Toaster>
    <Preview>
      <App />
    </Preview>
  </Toaster>,
)
