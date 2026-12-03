import { MAX_ROOM_PHONES } from '../../src/shared/calls'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCallHub } from '../../src/main/calls/callHub'
import type { CallPhone, CallSignal } from '../../src/shared/calls'

const mom: CallPhone = { id: 'phone-mom-0001', name: "Mom's phone" }
const dad: CallPhone = { id: 'phone-dad-0002', name: "Dad's phone" }
const SDP = 'v=0 fake sdp'

describe('voice call hub (v0.8.214)', () => {
  let online: CallPhone[]
  let toKiosk: { signal: CallSignal; phone: CallPhone }[]
  let toPhone: { id: string; signal: CallSignal }[]
  let hub: ReturnType<typeof createCallHub>
  beforeEach(() => {
    vi.useFakeTimers()
    online = [mom, dad]
    toKiosk = []
    toPhone = []
    hub = createCallHub({
      toKiosk: (signal, phone) => toKiosk.push({ signal, phone }),
      toPhone: (id, signal) => {
        if (!online.some((p) => p.id === id)) return false
        toPhone.push({ id, signal })
        return true
      },
      phones: () => online
    })
  })
  afterEach(() => vi.useRealTimers())

  it('tablet calls a phone: invite → accept → hang up', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-1', sdp: SDP })
    expect(toPhone).toEqual([{ id: mom.id, signal: { t: 'invite', id: 'call-1', sdp: SDP } }])
    hub.fromPhone(mom, { t: 'accept', id: 'call-1', sdp: 'answer' })
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'accept', id: 'call-1', sdp: 'answer' })
    expect(hub.current()?.status).toBe('active')
    // answered calls don't time out
    vi.advanceTimersByTime(60_000)
    expect(hub.current()?.status).toBe('active')
    hub.fromKiosk(mom.id, { t: 'end', id: 'call-1', reason: 'hung-up' })
    expect(toPhone.at(-1)?.signal).toEqual({ t: 'end', id: 'call-1', reason: 'hung-up' })
    expect(hub.current()).toBeNull()
  })

  it('a phone calls the tablet; the tablet declines', () => {
    hub.fromPhone(dad, { t: 'invite', id: 'call-2', sdp: SDP })
    expect(toKiosk).toEqual([{ signal: { t: 'invite', id: 'call-2', sdp: SDP }, phone: dad }])
    hub.fromKiosk(dad.id, { t: 'decline', id: 'call-2' })
    expect(toPhone).toEqual([{ id: dad.id, signal: { t: 'decline', id: 'call-2' } }])
    expect(hub.current()).toBeNull()
  })

  it('nobody answers in 30 s: both ends hear "no answer" and the line is free at once', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-3', sdp: SDP })
    vi.advanceTimersByTime(29_999)
    expect(hub.current()?.status).toBe('ringing')
    vi.advanceTimersByTime(1)
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'call-3', reason: 'no-answer' })
    expect(toPhone.at(-1)?.signal).toEqual({ t: 'end', id: 'call-3', reason: 'no-answer' })
    expect(hub.current()).toBeNull()
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-4', sdp: SDP })
    expect(hub.current()?.id).toBe('call-4')
  })

  it('one call at a time: a second caller hears busy', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-5', sdp: SDP })
    hub.fromPhone(dad, { t: 'invite', id: 'call-6', sdp: SDP })
    expect(toPhone.at(-1)).toEqual({ id: dad.id, signal: { t: 'end', id: 'call-6', reason: 'busy' } })
    expect(hub.current()?.id).toBe('call-5')
  })

  it("a phone that isn't open can't be called; one that closes while ringing ends the call", () => {
    online = [dad]
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-7', sdp: SDP })
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'call-7', reason: 'unavailable' })
    expect(hub.current()).toBeNull()
    hub.fromKiosk(dad.id, { t: 'invite', id: 'call-8', sdp: SDP })
    online = []
    hub.phoneGone(dad.id)
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'call-8', reason: 'unavailable' })
    expect(hub.current()).toBeNull()
  })

  it('group call (v0.8.221): the tablet rings several phones; each leg ends on its own', () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'grp-mom', sdp: SDP, with: ["Dad's phone"] })
    hub.fromKiosk(dad.id, { t: 'invite', id: 'grp-dad', sdp: SDP, with: ["Mom's phone"] })
    expect(hub.legs().map((l) => l.id)).toEqual(['grp-mom', 'grp-dad'])
    expect(toPhone.find((x) => x.id === mom.id)?.signal).toEqual({ t: 'invite', id: 'grp-mom', sdp: SDP, with: ["Dad's phone"] })
    hub.fromPhone(dad, { t: 'accept', id: 'grp-dad', sdp: 'a' })
    expect(toKiosk.at(-1)).toEqual({ signal: { t: 'accept', id: 'grp-dad', sdp: 'a' }, phone: dad })
    // Mom never answers: only her leg ends
    vi.advanceTimersByTime(30_000)
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'grp-mom', reason: 'no-answer' })
    expect(hub.legs().map((l) => [l.id, l.status])).toEqual([['grp-dad', 'active']])
    // a phone calling Home meanwhile hears busy
    hub.fromPhone(mom, { t: 'invite', id: 'mom-calls', sdp: SDP })
    expect(toPhone.at(-1)).toEqual({ id: mom.id, signal: { t: 'end', id: 'mom-calls', reason: 'busy' } })
    // the tablet adds Mom again (a new leg), then Dad leaves
    hub.fromKiosk(mom.id, { t: 'invite', id: 'grp-mom2', sdp: SDP })
    hub.fromPhone(dad, { t: 'end', id: 'grp-dad', reason: 'hung-up' })
    expect(hub.legs().map((l) => l.id)).toEqual(['grp-mom2'])
  })

  it(`group call: one leg per phone, at most ${MAX_ROOM_PHONES} phones`, () => {
    const more: CallPhone[] = [3, 4, 5, 6, 7].map((n) => ({ id: `phone-more-000${n}`, name: `Phone ${n}` }))
    online = [mom, dad, ...more]
    hub.fromKiosk(mom.id, { t: 'invite', id: 'leg-1', sdp: SDP })
    hub.fromKiosk(mom.id, { t: 'invite', id: 'leg-1b', sdp: SDP })
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'leg-1b', reason: 'busy' })
    hub.fromKiosk(dad.id, { t: 'invite', id: 'leg-2', sdp: SDP })
    more.forEach((p, i) => hub.fromKiosk(p.id, { t: 'invite', id: `leg-${i + 3}`, sdp: SDP }))
    // the 7th phone is one too many
    expect(toKiosk.at(-1)?.signal).toEqual({ t: 'end', id: 'leg-7', reason: 'busy' })
    expect(hub.legs()).toHaveLength(MAX_ROOM_PHONES)
  })

  it("ignores signals for another call or from the wrong phone", () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-9', sdp: SDP })
    hub.fromPhone(dad, { t: 'accept', id: 'call-9', sdp: 'x' })
    hub.fromPhone(mom, { t: 'accept', id: 'other', sdp: 'x' })
    expect(hub.current()?.status).toBe('ringing')
  })
})
