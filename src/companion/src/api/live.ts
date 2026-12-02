import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getToken } from './client'
import { forgetCurrentBase, kioskFetch } from './base'
import { phoneCalls, phoneHeaders, TABLET } from './calls'
import { startNativeCalls } from './nativeCall'

/** Retry delay after the stream drops (kiosk restarting, Wi-Fi ↔ Tailscale hand-off). */
const RETRY_MS = 3000

export interface LiveOptions {
  /** the tablet doesn't know this pairing any more (401): the calls app goes back to pairing */
  onUnpaired?: () => void
  /** the stream is up ('ok') or dropped and retrying ('down') — the calls app shows it */
  onLink?: (state: 'ok' | 'down') => void
}

/**
 * Listen to the kiosk's change stream (GET /api/events) and refetch the moment anything
 * changes — a note or reply shows up in about a second instead of on the 20s poll, which
 * stays as the fallback. fetch, not EventSource, so the token goes in a header (never the URL).
 * The same stream brings the tablet's call signals (the calls-only app, v0.8.224, uses it for
 * just those: the tablet sends it no data changes).
 */
export function useLiveUpdates(enabled: boolean, options: LiveOptions = {}): void {
  const queryClient = useQueryClient()
  const opts = useRef(options)
  opts.current = options
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let ctrl: AbortController | null = null
    let wake: (() => void) | null = null
    // set when the phone wakes: reconnect at once instead of after the retry delay
    let reconnectNow = false

    const refresh = (): void => void queryClient.invalidateQueries()

    const run = async (): Promise<void> => {
      // Android app: its Firebase token goes with the stream, so the tablet can ring it closed (v0.8.215)
      await startNativeCalls()
      let first = true
      while (!stopped) {
        ctrl = new AbortController()
        try {
          const res = await kioskFetch('/api/events', {
            // which phone this is, so the tablet can call it (v0.8.214)
            headers: { Authorization: `Bearer ${getToken() ?? ''}`, ...phoneHeaders() },
            signal: ctrl.signal,
            cache: 'no-store'
          })
          if (res.status === 401) {
            // unpaired: the full app's next rpc call drops to the pairing screen; the calls app has none
            opts.current.onUnpaired?.()
            return
          }
          if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
          opts.current.onLink?.('ok')
          // anything that changed while the stream was down
          if (!first) refresh()
          first = false
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
          let buf = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += value
            let end: number
            while ((end = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, end)
              buf = buf.slice(end + 2)
              const data = block
                .split('\n')
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5).trim())
                .join('')
              if (!data) continue
              // a call signal from the tablet goes to the call screen; anything else means "refetch"
              let call: unknown = null
              try {
                call = (JSON.parse(data) as { call?: unknown }).call ?? null
              } catch {
                call = null
              }
              if (call) void phoneCalls.receive(call as Parameters<typeof phoneCalls.receive>[0], TABLET)
              else refresh()
            }
          }
        } catch {
          // dropped or aborted: fall through to the retry
        }
        if (stopped) return
        opts.current.onLink?.('down')
        if (reconnectNow) {
          reconnectNow = false
          continue
        }
        // wait, unless the phone wakes up first
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, RETRY_MS)
          wake = () => {
            clearTimeout(t)
            resolve()
          }
        })
        wake = null
        reconnectNow = false
      }
    }

    // a phone coming back from sleep usually holds a dead stream: start a fresh one now
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') return
      // the app may have left home (or come back) while asleep: check which kiosk address answers
      forgetCurrentBase()
      reconnectNow = true
      ctrl?.abort()
      wake?.()
    }
    document.addEventListener('visibilitychange', onVisible)
    void run()
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', onVisible)
      ctrl?.abort()
      wake?.()
    }
  }, [enabled, queryClient])
}
