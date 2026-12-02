import { useStore } from 'zustand'
import type { CallSignal } from '@shared/calls'
import { createCallStore, type CallState } from '../lib/callStore'
import { getPhoneName } from '../lib/phoneName'
import { pairScope } from '../lib/pairScope'
import { getToken } from './client'
import { isNativeApp, kioskFetch } from './base'

const ID_KEY = 'osl.phoneId'

/** This phone's own id for calls: random, made once and kept (v0.8.214). */
export function getPhoneId(): string {
  try {
    let id = localStorage.getItem(ID_KEY)
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(ID_KEY, id)
    }
    return id
  } catch {
    return 'phone-without-storage'
  }
}

/**
 * v0.8.220: in the Android app the phone rings through Android (CallService), never through the
 * page: a WebAudio ring opens the WebView's sound output as MEDIA before the call's mic, the call's
 * sound then goes out on it, and the phone's echo canceller ignores media (echo + crackle). Only
 * when Android refused the native ring does the page ring itself.
 */
let nativeRingRefused = false
export function setNativeRingRefused(refused: boolean): void {
  nativeRingRefused = refused
}

/** The Android app's Firebase token (v0.8.215): lets the tablet ring this phone with the app closed. */
let pushToken: string | null = null
export function setPushToken(token: string | null): void {
  pushToken = token
}

/** Sent with the event stream and every call signal, so the tablet knows which phone this is. */
export function phoneHeaders(): Record<string, string> {
  return {
    'X-Phone-Id': getPhoneId(),
    'X-Phone-Name': encodeURIComponent(getPhoneName() || 'Phone'),
    ...(pushToken ? { 'X-Phone-Push': pushToken } : {})
  }
}

/**
 * The tablet, as the other end of a call from here: "Home" on the phone's call screen (v0.8.215),
 * "Family" on a calls-only phone (the grandparents', v0.8.224) — read when it's shown.
 */
export const TABLET = {
  id: 'kiosk',
  get name(): string {
    return pairScope.getState().home
  }
}

/**
 * The ring for an incoming call (every 3 s, CALL_RING_MS; the tablet ends an unanswered call after
 * 30 s, which stops it): a two-note tone plus a buzz, while the app is open.
 */
function phoneRing(): { start: () => void; stop: () => void } {
  let ctx: AudioContext | null = null
  let loop: ReturnType<typeof setInterval> | null = null
  const once = (): void => {
    // the Android app hidden / screen off: its native ring does it (over the lock screen), when
    // Android let it start
    if (isNativeApp() && !nativeRingRefused) return
    try {
      ctx ??= new AudioContext()
      void ctx.resume()
      const now = ctx.currentTime
      for (const [i, freq] of [660, 880, 660, 880].entries()) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.frequency.value = freq
        const t = now + i * 0.2
        gain.gain.setValueAtTime(0, t)
        gain.gain.linearRampToValueAtTime(0.25, t + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19)
        osc.connect(gain).connect(ctx.destination)
        osc.start(t)
        osc.stop(t + 0.2)
      }
    } catch {
      // no sound available: the buzz and the screen still show it
    }
    navigator.vibrate?.([400, 200, 400])
  }
  return {
    start() {
      if (loop) return
      once()
      loop = setInterval(once, 3_000)
    },
    stop() {
      if (loop) clearInterval(loop)
      loop = null
      navigator.vibrate?.(0)
      // v0.8.218: let go of the sound output too (it stayed open, as a media stream, through the
      // call and after it), and a tone still sounding stops at once
      void ctx?.close().catch(() => undefined)
      ctx = null
    }
  }
}

/** One call signal to the tablet (POST /api/call). */
export async function sendCallSignal(signal: CallSignal): Promise<void> {
  const res = await kioskFetch('/api/call', {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken() ?? ''}`, 'Content-Type': 'application/json', ...phoneHeaders() },
    body: JSON.stringify(signal)
  })
  if (!res.ok) throw new Error(`call ${res.status}`)
}

/** This phone's side of calls: signals go to the tablet over POST /api/call. */
export const phoneCalls = createCallStore({
  send: (_to: string, signal: CallSignal) => sendCallSignal(signal),
  ring: phoneRing()
})

export function usePhoneCall<T>(pick: (s: CallState) => T): T {
  return useStore(phoneCalls.store, pick)
}
