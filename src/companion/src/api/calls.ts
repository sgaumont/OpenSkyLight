import { useStore } from 'zustand'
import type { CallSignal } from '@shared/calls'
import { createCallStore, type CallState } from '../lib/callStore'
import { getPhoneName } from '../lib/phoneName'
import { getToken } from './client'
import { kioskFetch } from './base'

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

/** Sent with the event stream and every call signal, so the tablet knows which phone this is. */
export function phoneHeaders(): Record<string, string> {
  return { 'X-Phone-Id': getPhoneId(), 'X-Phone-Name': encodeURIComponent(getPhoneName() || 'Phone') }
}

/** The tablet, as the other end of a call from here. */
export const TABLET = { id: 'kiosk', name: 'Tablet' }

/**
 * The ring for an incoming call (every 3 s, CALL_RING_MS; the tablet ends an unanswered call after
 * 30 s, which stops it): a two-note tone plus a buzz, while the app is open.
 */
function phoneRing(): { start: () => void; stop: () => void } {
  let ctx: AudioContext | null = null
  let loop: ReturnType<typeof setInterval> | null = null
  const once = (): void => {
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
    }
  }
}

/** This phone's side of calls: signals go to the tablet over POST /api/call. */
export const phoneCalls = createCallStore({
  async send(_to: string, signal: CallSignal) {
    const res = await kioskFetch('/api/call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${getToken() ?? ''}`, 'Content-Type': 'application/json', ...phoneHeaders() },
      body: JSON.stringify(signal)
    })
    if (!res.ok) throw new Error(`call ${res.status}`)
  },
  ring: phoneRing()
})

export function usePhoneCall<T>(pick: (s: CallState) => T): T {
  return useStore(phoneCalls.store, pick)
}
