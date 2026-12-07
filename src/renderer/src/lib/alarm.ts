import { CALL_RING_MS, CALL_TIMEOUT_MS } from '@shared/calls'
/**
 * A gentle repeating chime via the Web Audio API — no bundled sound file. Each loop is
 * reference-counted, so several ringing timers share one; loops share the audio context.
 */
let ctx: AudioContext | null = null

/** One ding; `ringS` is how long each note takes to fade out. */
function chime(ringS: number): void {
  if (!ctx) return
  const now = ctx.currentTime
  // a two-note ding, soft attack/release so it isn't harsh on a kitchen wall
  for (const [i, freq] of [880, 1320].entries()) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    const t = now + i * 0.18
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.22, t + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + ringS)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + ringS + 0.05)
  }
}

/**
 * A chime that rings now and then every `intervalMs` while anything holds it — at most `maxRings`
 * times per start (the card stays up, silently, after that). No `maxRings`: until stopped.
 */
function chimeLoop(intervalMs: number, ringS = 0.5, maxRings = Infinity): { start(): void; stop(): void } {
  let loop: number | undefined
  let refs = 0
  let rung = 0
  return {
    start() {
      refs += 1
      if (loop !== undefined) return
      try {
        ctx = ctx ?? new AudioContext()
        void ctx.resume()
      } catch {
        return
      }
      chime(ringS)
      rung = 1
      if (rung >= maxRings) return
      loop = window.setInterval(() => {
        chime(ringS)
        rung += 1
        if (rung >= maxRings) {
          window.clearInterval(loop)
          loop = undefined
        }
      }, intervalMs)
    },
    stop() {
      refs = Math.max(0, refs - 1)
      if (refs > 0 || loop === undefined) return
      window.clearInterval(loop)
      loop = undefined
    }
  }
}

/** Finished kitchen timers: insistent — they ring until someone taps OK. */
const timerAlarm = chimeLoop(1500)
export const startAlarm = timerAlarm.start
export const stopAlarm = timerAlarm.stop

/** Chimes other than timers and chat ring at most this many times, then stay up quietly. */
export const MAX_RINGS = 3

/** A 🔔 Ring chat message rings this many times (user's choice, v0.8.210; was 3), then waits quietly. */
export const CHAT_RINGS = 10

/** A kid has saved up for their goal (OPE-26): a happy ding, MAX_RINGS times, nothing to dismiss. */
const goalChime = chimeLoop(1500, 0.8, MAX_RINGS)
export function goalReachedChime(): void {
  goalChime.start()
  window.setTimeout(goalChime.stop, 1500 * MAX_RINGS + 500)
}

/** A family note waiting on the kiosk: a ding every 6 seconds (10 in all, v0.8.211), with a longer ring. */
export const NOTE_CHIME_MS = 6_000
const noteChime = chimeLoop(NOTE_CHIME_MS, 1.2, CHAT_RINGS)
export const startNoteChime = noteChime.start
export const stopNoteChime = noteChime.stop

/**
 * An incoming voice call (v0.8.214, user's rule): rings every 3 s for up to 30 s; the call hub ends an
 * unanswered call then ("No answer"), which stops it.
 */
const callRing = chimeLoop(CALL_RING_MS, 1.2, Math.ceil(CALL_TIMEOUT_MS / CALL_RING_MS))
export const startCallRing = callRing.start
export const stopCallRing = callRing.stop
