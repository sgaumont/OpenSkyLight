import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// count dings: each chime() makes two oscillators (a two-note ding)
let oscillators = 0
class FakeAudioContext {
  currentTime = 0
  destination = {}
  resume(): Promise<void> {
    return Promise.resolve()
  }
  createOscillator(): object {
    oscillators += 1
    return { type: '', frequency: { value: 0 }, connect: (g: { connect: () => void }) => g, start() {}, stop() {} }
  }
  createGain(): object {
    const g = { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: () => g }
    return g
  }
}
const rings = (): number => oscillators / 2
// renderer code: imported by a plain string so the node typecheck (which can't see DOM types) skips it
const ALARM: string = '../../src/renderer/src/lib/alarm'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Alarm = Record<string, any>

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  oscillators = 0
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('AudioContext', FakeAudioContext)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('tablet chimes', () => {
  it('a chat message rings 10 times, then stays quiet while it waits', async () => {
    const a = (await import(ALARM)) as Alarm
    a.startNoteChime()
    vi.advanceTimersByTime(a.NOTE_CHIME_MS * 30)
    expect(rings()).toBe(10)
    a.stopNoteChime()
    // a new message later rings 10 more
    a.startNoteChime()
    vi.advanceTimersByTime(a.NOTE_CHIME_MS * 30)
    expect(rings()).toBe(20)
    a.stopNoteChime()
  })

  it('time to leave has no chime at all', async () => {
    const a = (await import(ALARM)) as Alarm
    expect(a.startLeaveChime).toBeUndefined()
  })

  it('a finished timer keeps ringing until someone taps OK', async () => {
    const a = (await import(ALARM)) as Alarm
    a.startAlarm()
    vi.advanceTimersByTime(1500 * 20)
    expect(rings()).toBe(21)
    a.stopAlarm()
    vi.advanceTimersByTime(1500 * 20)
    expect(rings()).toBe(21)
  })

  it('stopping early stops the rings', async () => {
    const a = (await import(ALARM)) as Alarm
    a.startNoteChime()
    vi.advanceTimersByTime(a.NOTE_CHIME_MS)
    a.stopNoteChime()
    vi.advanceTimersByTime(a.NOTE_CHIME_MS * 5)
    expect(rings()).toBe(2)
  })
})
