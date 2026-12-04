import { QualityMeter, type CallQuality, type Stat } from '@shared/callQuality'
import type { PhoneAudio } from '@shared/calls'

/**
 * Call quality during a call (v0.8.217), for callPeer.ts (phone app + tablet): samples getStats()
 * into the shared `QualityMeter` and passes the reports on. See src/shared/callQuality.ts.
 */

/** a getStats() sample this often, and a report to the other end every REPORT_EVERY samples (10 s) */
export const STATS_MS = 2_000
const REPORT_EVERY = 5

/** Where call-quality reports go: the tablet sets it (→ main); the phone has none and only sends. */
export type QualitySink = (q: CallQuality, from: 'here' | 'other') => void
let qualitySink: QualitySink | null = null
export function setCallQualitySink(sink: QualitySink | null): void {
  qualitySink = sink
}

/** A "ctl" data-channel message from the other end: its report goes to the sink (main checks every field). */
export function takeRemoteQuality(m: { q?: unknown }): void {
  const q = m.q as CallQuality | undefined
  if (q && typeof q === 'object' && typeof q.sid === 'string') qualitySink?.(q, 'other')
}

/**
 * The Android app's look at how the phone runs the call's sound (v0.8.218, nativeCall.ts sets it):
 * read once a few seconds into each call and sent with every report after that.
 */
export type DeviceAudioProbe = () => Promise<PhoneAudio | null>
let deviceProbe: DeviceAudioProbe | null = null
export function setDeviceAudioProbe(probe: DeviceAudioProbe | null): void {
  deviceProbe = probe
}
/** the probe runs at this sample (6 s in: the mic and the speaker are both going by then) */
const PROBE_AT_SAMPLE = 3

const sessionId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

/**
 * Measures one call: `start()` once connected (a sample every 2 s; every 10 s the report goes to the
 * sink and, through `send`, to the other end), `stop()` when it ends (the final report, up to the
 * last sample, goes out the same way before the channel closes).
 */
export function watchQuality(
  pc: RTCPeerConnection,
  video: boolean,
  send: (msg: string) => void,
  /** why our camera didn't open in a video call (v0.8.236), null when it did */
  camError: string | null = null
): { start(): void; stop(): void } {
  const meter = new QualityMeter(sessionId(), video)
  let timer: ReturnType<typeof setInterval> | null = null
  let samples = 0
  let stopped = false
  let device: PhoneAudio | null = null
  const share = (report: CallQuality): void => {
    let q: CallQuality = device ? { ...report, device } : report
    if (camError) q = { ...q, camError }
    qualitySink?.(q, 'here')
    try {
      send(JSON.stringify({ q }))
    } catch {
      // the channel is going away
    }
  }
  const sample = async (): Promise<void> => {
    try {
      const stats = await pc.getStats()
      if (stopped) return
      // the codec we send, as negotiated (red first = redundancy on)
      const audio = pc.getSenders().find((s) => s.track?.kind === 'audio')
      const sendCodec = audio?.getParameters().codecs?.[0]?.mimeType
      meter.add(stats.values() as Iterable<Stat>, Date.now(), sendCodec)
      samples += 1
      if (samples === PROBE_AT_SAMPLE && deviceProbe) {
        device = await deviceProbe().catch(() => null)
        if (stopped) return
      }
      if (samples % REPORT_EVERY === 0) share(meter.report(false))
    } catch {
      // the connection closed mid-read
    }
  }
  return {
    start() {
      if (timer || stopped) return
      timer = setInterval(() => void sample(), STATS_MS)
      void sample()
    },
    stop() {
      if (stopped) return
      stopped = true
      if (!timer) return
      clearInterval(timer)
      share(meter.report(true))
    }
  }
}
