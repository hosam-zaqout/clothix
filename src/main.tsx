import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import DevPanel from './dev/DevPanel'
import { ErrorBoundary } from './ui/ErrorBoundary'
import './styles.css'
import { initUpdates } from './ui/UpdateBar'

initUpdates()

// لوحة المطوّر منفصلة: تُفتح عبر الرابط #dev
const isDev = () => window.location.hash.replace(/^#\/?/, '').startsWith('dev')
const devAtStart = isDev()
window.addEventListener('hashchange', () => {
  if (isDev() !== devAtStart) window.location.reload()
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>{devAtStart ? <DevPanel /> : <App />}</ErrorBoundary>
  </React.StrictMode>
)
