import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { adoptTokenFromUrl, refreshPairScope } from './api/client'
import { setScopeChecking } from './lib/pairScope'
import { registerServiceWorker } from './api/push'
import { mirrorToNative } from './api/base'
import { getPhoneName } from './lib/phoneName'
import { Root } from './Root'
import './styles.css'

// pairing QR puts the token in the fragment; stash it before anything renders, then ask the tablet
// whether it's a full or a calls-only pairing (v0.8.224; a calls-only one switches to the calls screen)
if (adoptTokenFromUrl()) {
  setScopeChecking(true)
  void refreshPairScope()
    .catch(() => undefined)
    .finally(() => setScopeChecking(false))
}
// phone notifications (only where the page is https, i.e. the Tailscale address)
registerServiceWorker()
// Android app: keep the native copy of this phone's name in step (no-op on the web app)
mirrorToNative('osl.phoneName', getPhoneName() || null)

// the companion follows the phone's own theme (the kiosk follows the sun)
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
const applyTheme = (): void => {
  document.documentElement.classList.toggle('dark', darkQuery.matches)
}
applyTheme()
darkQuery.addEventListener('change', applyTheme)

const queryClient = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  </StrictMode>
)
