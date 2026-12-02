import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCallHub } from '../../src/main/calls/callHub'
import { createPhoneBook } from '../../src/main/calls/phoneBook'
import type { CallPhone, CallSignal } from '../../src/shared/calls'

const mom: CallPhone = { id: 'phone-mom-0001', name: "Mom's phone" }
const SDP = 'v=0 fake sdp'
const TOKEN = 'fcm-token-abcdefghijklmnopqrstuvwxyz:0123'

describe('calling a phone whose app is closed (v0.8.215)', () => {
  let online: CallPhone[]
  let toKiosk: CallSignal[]
  let toPhone: CallSignal[]
  let pushes: { action: string; id: string; video?: boolean }[]
  let canPush: boolean
  let hub: ReturnType<typeof createCallHub>
  beforeEach(() => {
    vi.useFakeTimers()
    online = []
    toKiosk = []
    toPhone = []
    pushes = []
    canPush = true
    hub = createCallHub({
      toKiosk: (signal) => toKiosk.push(signal),
      toPhone: (id, signal) => {
        if (!online.some((p) => p.id === id)) return false
        toPhone.push(signal)
        return true
      },
      phones: () => online,
      lookup: (id) => (id === mom.id ? mom : null),
      ringPush: (_id, callId, video) => {
        if (!canPush) return false
        pushes.push(video ? { action: 'ring', id: callId, video } : { action: 'ring', id: callId })
        return true
      },
      cancelPush: (_id, callId) => void pushes.push({ action: 'cancel', id: callId })
    })
  })
  afterEach(() => vi.useRealTimers())

  it('rings it through Firebase and hands the invite over when Answer opens the app', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c1', sdp: SDP })
    expect(pushes).toEqual([{ action: 'ring', id: 'c1' }])
    expect(hub.current()).toMatchObject({ status: 'ringing', phone: mom })
    expect(toKiosk).toEqual([])
    // the app starts, its event stream connects
    online = [mom]
    hub.phoneArrived(mom.id)
    expect(toPhone).toEqual([{ t: 'invite', id: 'c1', sdp: SDP }])
    // a second connect doesn't hand it over twice
    hub.phoneArrived(mom.id)
    expect(toPhone).toHaveLength(1)
    hub.fromPhone(mom, { t: 'accept', id: 'c1', sdp: 'answer' })
    expect(toKiosk.at(-1)).toEqual({ t: 'accept', id: 'c1', sdp: 'answer' })
    expect(hub.current()?.status).toBe('active')
    expect(pushes).toHaveLength(1)
  })

  it('the open app is rung through Firebase too (its screen silences the native ring)', () => {
    online = [mom]
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c2', sdp: SDP })
    expect(toPhone).toHaveLength(1)
    expect(pushes).toEqual([{ action: 'ring', id: 'c2' }])
  })

  it('nobody answers: "No answer" after 30 s, and the native ring is cancelled (missed call)', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c3', sdp: SDP })
    vi.advanceTimersByTime(30_000)
    expect(toKiosk.at(-1)).toEqual({ t: 'end', id: 'c3', reason: 'no-answer' })
    expect(pushes.at(-1)).toEqual({ action: 'cancel', id: 'c3' })
    expect(hub.current()).toBeNull()
  })

  it('the tablet hangs up while it rings: the native ring is cancelled', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c4', sdp: SDP })
    hub.fromKiosk(mom.id, { t: 'end', id: 'c4', reason: 'hung-up' })
    expect(pushes.at(-1)).toEqual({ action: 'cancel', id: 'c4' })
  })

  it('declined from the notification: no cancel goes back (it already stopped)', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c5', sdp: SDP })
    hub.fromPhone(mom, { t: 'decline', id: 'c5' })
    expect(toKiosk.at(-1)).toEqual({ t: 'decline', id: 'c5' })
    expect(pushes).toEqual([{ action: 'ring', id: 'c5' }])
    expect(hub.current()).toBeNull()
  })

  it("the app's stream dropping doesn't end a call that rings through Firebase; it gets the invite again", () => {
    online = [mom]
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c6', sdp: SDP })
    online = []
    hub.phoneGone(mom.id)
    expect(hub.current()?.status).toBe('ringing')
    online = [mom]
    hub.phoneArrived(mom.id)
    expect(toPhone).toEqual([
      { t: 'invite', id: 'c6', sdp: SDP },
      { t: 'invite', id: 'c6', sdp: SDP }
    ])
  })

  it('a video call rings as a video call (v0.8.216)', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c8', sdp: SDP, video: true })
    expect(pushes).toEqual([{ action: 'ring', id: 'c8', video: true }])
    online = [mom]
    hub.phoneArrived(mom.id)
    expect(toPhone).toEqual([{ t: 'invite', id: 'c8', sdp: SDP, video: true }])
  })

  it("can't ring it (no token / no Firebase key) and the app is closed: unavailable", () => {
    canPush = false
    hub.fromKiosk(mom.id, { t: 'invite', id: 'c7', sdp: SDP })
    expect(toKiosk).toEqual([{ t: 'end', id: 'c7', reason: 'unavailable' }])
    expect(hub.current()).toBeNull()
  })
})

describe('the phone book', () => {
  const store = (): { getRaw: (k: string) => string | null; setRaw: (k: string, v: string) => void; data: Map<string, string> } => {
    const data = new Map<string, string>()
    return { data, getRaw: (k) => data.get(k) ?? null, setRaw: (k, v) => void data.set(k, v) }
  }

  it('remembers phones with their token, keeps the token when a request has none, and survives a restart', () => {
    const s = store()
    let now = 1_000_000
    const book = createPhoneBook(s, () => now)
    book.note(mom, TOKEN)
    book.note({ ...mom, name: "Mom's new phone" }, null)
    expect(book.get(mom.id)).toEqual({ id: mom.id, name: "Mom's new phone", push: TOKEN })
    expect(createPhoneBook(s, () => now).list()).toEqual([{ id: mom.id, name: "Mom's new phone", push: TOKEN }])
    // a junk header isn't kept
    book.note(mom, 'bad token!')
    expect(book.get(mom.id)?.push).toBe(TOKEN)
    book.dropPush(mom.id)
    expect(book.get(mom.id)?.push).toBeNull()
    // not seen for 60 days: forgotten
    now += 61 * 24 * 60 * 60 * 1000
    expect(book.list()).toEqual([])
  })

  it("doesn't rewrite the store on every reconnect", () => {
    const s = store()
    const writes = vi.fn(s.setRaw)
    const book = createPhoneBook({ getRaw: s.getRaw, setRaw: writes }, () => 5)
    book.note(mom, TOKEN)
    book.note(mom, TOKEN)
    book.note(mom, null)
    expect(writes).toHaveBeenCalledTimes(1)
  })
})
