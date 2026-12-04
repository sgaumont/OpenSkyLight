import type { CallRecordingMeta } from '@shared/calls'
import { ipcInvoke } from '../../api/client'

/**
 * Diagnostic call recording (v0.8.239; main/calls/callRecording.ts holds the switch). When main says so,
 * records the first seconds of the call as a 2-channel WAV: left = the tablet's microphone exactly as it
 * is sent (Chromium's echo cancelling + noise suppression applied), right = the same microphone raw (all
 * processing off). Clicks in both = the Surface's mic / driver; only in the left = Chromium's processing.
 *
 * A ScriptProcessor runs on this page's thread: when the page is late it misses audio, so every jump in
 * its clock is written down (`gaps`) — a click at one of those times may be the recorder's own.
 */

/** a big buffer so a busy page rarely makes it miss audio (≈340 ms at 48 kHz) */
const BLOCK = 16_384
/** the clock is reported in 128-frame steps and wobbles a few ms; a missed block jumps by ~340 ms */
const GAP_S = 0.05

let active: { t0: number; marks: CallRecordingMeta['marks'] } | null = null
/** asking main or recording: a second leg's mic doesn't start another (main's flag is one call anyway) */
let busy = false

/** a call event, written into the recording's notes (no-op when nothing is recording) */
export function markRecording(what: string): void {
  if (active) active.marks.push({ atS: Math.round((performance.now() - active.t0) / 100) / 10, what: what.slice(0, 120) })
}

/** a call leg has its microphone: record it if main says so (main's flag file allows one call) */
export function maybeRecordCall(sent: MediaStreamTrack, video: boolean): void {
  if (busy) return
  busy = true
  void (async () => {
    try {
      const go = await ipcInvoke('call:recordTake', undefined)
      if (go) await record(sent, video, go.seconds)
    } catch (e) {
      console.warn('[calls] call recording failed', e)
    } finally {
      active = null
      busy = false
    }
  })()
}

async function record(sent: MediaStreamTrack, video: boolean, seconds: number): Promise<void> {
  const startedAt = new Date().toISOString()
  active = { t0: performance.now(), marks: [] }
  const raw = await navigator.mediaDevices
    .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false })
    .catch(() => null)
  const rawTrack = raw?.getAudioTracks()[0] ?? null
  const ctx = new AudioContext({ sampleRate: 48_000 })
  await ctx.resume().catch(() => undefined)
  const merger = ctx.createChannelMerger(2)
  ctx.createMediaStreamSource(new MediaStream([sent])).connect(merger, 0, 0)
  if (rawTrack) ctx.createMediaStreamSource(new MediaStream([rawTrack])).connect(merger, 0, 1)
  const proc = ctx.createScriptProcessor(BLOCK, 2, 2)
  const silent = ctx.createGain()
  silent.gain.value = 0
  merger.connect(proc)
  proc.connect(silent)
  silent.connect(ctx.destination)

  const left: Float32Array[] = []
  const right: Float32Array[] = []
  const gaps: CallRecordingMeta['gaps'] = []
  const want = seconds * ctx.sampleRate
  let frames = 0
  let expected = -1
  let firstAt = -1
  let lastEnd = 0
  await new Promise<void>((done) => {
    const safety = setTimeout(done, (seconds + 15) * 1000)
    proc.onaudioprocess = (e) => {
      const t = e.playbackTime
      if (firstAt < 0) firstAt = t
      if (expected >= 0 && Math.abs(t - expected) > GAP_S) gaps.push({ atS: Math.round((frames / ctx.sampleRate) * 1000) / 1000, jumpMs: Math.round((t - expected) * 1000) })
      expected = t + BLOCK / ctx.sampleRate
      lastEnd = expected
      left.push(new Float32Array(e.inputBuffer.getChannelData(0)))
      right.push(new Float32Array(e.inputBuffer.getChannelData(1)))
      frames += BLOCK
      if (frames >= want || sent.readyState === 'ended') {
        clearTimeout(safety)
        done()
      }
    }
  })
  proc.onaudioprocess = null
  merger.disconnect()
  proc.disconnect()
  raw?.getTracks().forEach((t) => t.stop())
  await ctx.close().catch(() => undefined)

  const meta: CallRecordingMeta = {
    startedAt,
    sampleRate: ctx.sampleRate,
    seconds: Math.round((frames / ctx.sampleRate) * 1000) / 1000,
    channels: ['sent (echo cancelling + noise suppression)', rawTrack ? 'raw mic (no processing)' : 'none (raw mic refused)'],
    gaps: gaps.slice(0, 500),
    clockS: firstAt >= 0 ? Math.round((lastEnd - firstAt) * 1000) / 1000 : 0,
    video,
    marks: active?.marks.slice(0, 50) ?? [],
    sentSettings: JSON.stringify(sent.getSettings()).slice(0, 2000),
    rawSettings: JSON.stringify(rawTrack?.getSettings() ?? null).slice(0, 2000)
  }
  await ipcInvoke('call:recordSave', { wav: wav16(left, right, ctx.sampleRate), meta })
}

/** two channels of float blocks → a 16-bit PCM WAV */
export function wav16(left: Float32Array[], right: Float32Array[], rate: number): Uint8Array {
  const n = left.reduce((a, b) => a + b.length, 0)
  const buf = new ArrayBuffer(44 + n * 4)
  const v = new DataView(buf)
  const str = (at: number, s: string): void => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 4, true)
  let at = 44
  const s16 = (x: number): number => Math.max(-32768, Math.min(32767, Math.round(x * 32767)))
  left.forEach((l, b) => {
    const r = right[b]
    for (let i = 0; i < l.length; i++) {
      v.setInt16(at, s16(l[i]), true)
      v.setInt16(at + 2, s16(r?.[i] ?? 0), true)
      at += 4
    }
  })
  return new Uint8Array(buf)
}
