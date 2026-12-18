import { useSyncExternalStore } from 'react'
import { ProjectsScreen } from '@/screens/projects'
import { Workspace, type Panel, PANEL_IDS } from '@/screens/workspace'

// Hash routing (#/p/<project>/<panel>) is enough for these views, and links survive reloads.
const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const route = () => window.location.hash

export default function App() {
  const hash = useSyncExternalStore(subscribe, route)
  const match = /^#\/p\/([^/]+)(?:\/(\w+))?$/.exec(hash)
  if (!match) return <ProjectsScreen onOpen={(p) => (window.location.hash = `/p/${p}`)} />
  const id = match[1]
  const panel = PANEL_IDS.includes(match[2] as Panel) ? (match[2] as Panel) : 'setup'
  return (
    <Workspace
      key={id}
      id={id}
      panel={panel}
      onPanel={(p) => (window.location.hash = `/p/${id}/${p}`)}
      onExit={() => (window.location.hash = '')}
    />
  )
}
