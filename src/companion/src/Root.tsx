import { lazy, Suspense } from 'react'
import { getToken } from './api/client'
import { CallsApp } from './CallsApp'
import { usePairScope } from './lib/pairScope'

// the full app (tabs, chat, chores…) only loads on phones that use it — never on a calls-only one
const App = lazy(() => import('./App'))

/**
 * Which app this phone gets (v0.8.224): a calls-only pairing (the grandparents') opens the calls
 * screen; everything else, unpaired included (its pairing screen), is the full app.
 */
export function Root() {
  const scope = usePairScope((s) => s.scope)
  // a pairing link just opened: which app is the tablet's call (a moment; nothing flashes meanwhile)
  const checking = usePairScope((s) => s.checking)
  if (checking) return null
  if (scope === 'calls' && getToken() !== null) return <CallsApp />
  return (
    <Suspense fallback={null}>
      <App />
    </Suspense>
  )
}
