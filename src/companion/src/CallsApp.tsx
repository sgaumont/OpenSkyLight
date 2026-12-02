import { useEffect, useRef, useState } from 'react'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { clearToken } from './api/client'
import { phoneCalls, TABLET, usePhoneCall } from './api/calls'
import { useLiveUpdates } from './api/live'
import { CallScreen, CameraGlyph, PhoneGlyph } from './components/CallScreen'
import { UpdateBanner } from './components/UpdateBanner'
import { startBackButton } from './lib/backButton'
import { usePairScope } from './lib/pairScope'
import { AppLine, CallsLine } from './pages/NotificationsSheet'
import { SkyWindowIcon } from './pages/PairScreen'

/** How long the link to the tablet may be down before the screen says so (a reconnect takes ~3 s). */
const DOWN_AFTER_MS = 8_000

/**
 * The calls-only app (v0.8.224, the grandparents' phones): paired with a calls-only code, Family
 * Skyview is just this — call the tablet ("Family"), by video or voice, and answer its calls. No
 * tabs, no chat, no data: the tablet refuses this pairing everything but calls anyway.
 *
 * It must not open any sound of its own (WebAudio, <audio>) before a call's microphone: on Android
 * the call would then play as media and the phone's echo canceller ignores it (v0.8.219/220). The
 * ringing is the app's native ring, as in the full app.
 */
export function CallsApp() {
  const home = usePairScope((s) => s.home)
  const kind = usePhoneCall((s) => s.view.kind)
  const [link, setLink] = useState<'connecting' | 'ok' | 'down'>('connecting')
  const downTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // say "can't reach" only when the link stays down a while (not during a quick reconnect)
  const armDown = (): void => {
    if (downTimer.current) return
    downTimer.current = setTimeout(() => {
      downTimer.current = null
      setLink('down')
    }, DOWN_AFTER_MS)
  }
  useEffect(() => {
    armDown()
    return () => {
      if (downTimer.current) clearTimeout(downTimer.current)
      downTimer.current = null
    }
  }, [])

  // the tablet's call signals arrive on the same stream as the full app's; the tablet sends this
  // pairing nothing else. Removed on the tablet (401) → back to the pairing screen.
  useLiveUpdates(true, {
    onUnpaired: () => clearToken(),
    onLink: (state) => {
      if (state === 'ok') {
        if (downTimer.current) clearTimeout(downTimer.current)
        downTimer.current = null
        setLink('ok')
      } else {
        armDown()
      }
    }
  })

  // Android back: a call screen handles its own (decline / hang up); otherwise the app steps aside
  useEffect(() => startBackButton(() => false), [])

  // the status bar's icons follow the phone's light / dark switch (as in the full app)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => void SystemBars.setStyle({ style: dark.matches ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
    apply()
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [])

  const idle = kind === 'idle'
  const big =
    'pressable flex min-h-24 w-full items-center justify-center gap-4 rounded-3xl px-6 text-2xl font-extrabold text-white shadow-card disabled:opacity-50'
  return (
    <div
      className="flex h-full flex-col px-6"
      style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))', paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      data-calls-app
    >
      {/* a newer app on the tablet: the small update chip, as in the full app */}
      <div className="flex min-h-11 justify-end">
        <UpdateBanner />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <SkyWindowIcon />
        <h1 className="font-display text-4xl font-semibold" data-calls-home>
          {home}
        </h1>
        <p
          className={`max-w-xs text-lg font-bold ${link === 'down' ? 'text-ember' : 'text-ink-soft'}`}
          role="status"
          data-calls-link={link}
        >
          {link === 'ok' ? (
            <>
              <span className="mr-2 inline-block h-3 w-3 rounded-full bg-[#30a46c] align-middle" aria-hidden />
              Ready for calls
            </>
          ) : link === 'down' ? (
            `Can't reach ${home} right now. Check this phone's internet.`
          ) : (
            `Connecting to ${home}…`
          )}
        </p>
      </div>

      <div className="mx-auto flex w-full max-w-sm flex-col gap-4">
        <button
          type="button"
          onClick={() => void phoneCalls.call(TABLET, true)}
          disabled={!idle}
          aria-label={`Video call ${home}`}
          className={`${big} bg-[#2b7a4b]`}
          data-calls-video
        >
          <CameraGlyph size={34} />
          Video call {home}
        </button>
        <button
          type="button"
          onClick={() => void phoneCalls.call(TABLET)}
          disabled={!idle}
          aria-label={`Call ${home}`}
          className={`${big} bg-[#263B5E]`}
          data-calls-voice
        >
          <PhoneGlyph size={30} />
          Call {home}
        </button>
      </div>

      <div className="mx-auto mt-5 w-full max-w-sm">
        <CallsLine from={home} />
        <AppLine />
      </div>

      <CallScreen />
    </div>
  )
}
