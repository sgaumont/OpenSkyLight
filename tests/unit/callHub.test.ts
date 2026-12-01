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

  it("ignores signals for another call or from the wrong phone", () => {
    hub.fromKiosk(mom.id, { t: 'invite', id: 'call-9', sdp: SDP })
    hub.fromPhone(dad, { t: 'accept', id: 'call-9', sdp: 'x' })
    hub.fromPhone(mom, { t: 'accept', id: 'other', sdp: 'x' })
    expect(hub.current()?.status).toBe('ringing')
  })
})
