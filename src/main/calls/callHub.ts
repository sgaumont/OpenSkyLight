import { CALL_TIMEOUT_MS, MAX_ROOM_PHONES, type CallEndReason, type CallPhone, type CallSignal } from '@shared/calls'

interface Call {
  id: string
  phone: CallPhone
  caller: 'kiosk' | 'phone'
  status: 'ringing' | 'active'
  timer: ReturnType<typeof setTimeout> | null
  /** the tablet's invite (kept: a phone rung while closed gets it when its app connects) */
  invite: CallSignal | null
  /** the phone's app doesn't have the invite yet */
  waiting: boolean
  /** the phone was rung through Firebase (so it needs a "cancel" if the tablet gives up) */
  pushed: boolean
}

export interface CallHubDeps {
  /** to the tablet's screen (push:call) */
  toKiosk: (signal: CallSignal, phone: CallPhone) => void
  /** to one phone's event stream; false when that phone isn't connected */
  toPhone: (phoneId: string, signal: CallSignal) => boolean
  /** the phones with the app open */
  phones: () => CallPhone[]
  /** a phone the tablet knows but whose app may be closed (the phone book) */
  lookup?: (phoneId: string) => CallPhone | null
  /**
   * Ring the phone through Firebase (v0.8.215): it rings natively even with the app closed and
   * the screen off. False when it can't (no token for it, no Firebase key on the tablet).
   */
  ringPush?: (phoneId: string, callId: string, video: boolean) => boolean
  /** stop that native ring (the tablet hung up / nobody answered): it shows "Missed call" */
  cancelPush?: (phoneId: string, callId: string) => void
  timeoutMs?: number
}

/**
 * The tablet's calls (v0.8.214): the hub relays the signals, says "busy" to a second caller, and
 * ends a leg nobody answers after CALL_TIMEOUT_MS (both ends hear "no answer").
 *
 * v0.8.215: the tablet can call a phone whose app is closed. The phone is rung through Firebase
 * (always, when it can be: the open app silences the native ring itself), and the invite waits
 * here until the phone's app connects its event stream (Answer opens it), then it's handed over.
 *
 * v0.8.221 (group calls): the tablet may have up to MAX_ROOM_PHONES legs at once, one per phone,
 * each its own call (id) with its own ring, timeout and end. A phone calling the tablet while it's
 * on any call hears "busy" (the tablet can add it instead).
 */
export function createCallHub(deps: CallHubDeps) {
  const legs = new Map<string, Call>()
  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS

  const legOf = (phoneId: string): Call | undefined => [...legs.values()].find((c) => c.phone.id === phoneId)

  function finish(c: Call): void {
    if (c.timer) clearTimeout(c.timer)
    legs.delete(c.id)
  }

  /** the phone's native ring has to stop (the call ended before it was answered) */
  function cancelRing(c: Call): void {
    if (c.pushed && c.status === 'ringing') deps.cancelPush?.(c.phone.id, c.id)
  }

  function ring(c: Call): void {
    c.timer = setTimeout(() => {
      if (legs.get(c.id) !== c || c.status !== 'ringing') return
      const end: CallSignal = { t: 'end', id: c.id, reason: 'no-answer' }
      deps.toKiosk(end, c.phone)
      deps.toPhone(c.phone.id, end)
      cancelRing(c)
      finish(c)
    }, timeoutMs)
  }

  function endKiosk(id: string, reason: CallEndReason, phone: CallPhone): void {
    deps.toKiosk({ t: 'end', id, reason }, phone)
  }

  function phoneNamed(phoneId: string): CallPhone {
    return deps.phones().find((p) => p.id === phoneId) ?? deps.lookup?.(phoneId) ?? { id: phoneId, name: 'Phone' }
  }

  return {
    /** the tablet's screen sent a signal for `phoneId` */
    fromKiosk(phoneId: string, s: CallSignal): void {
      const phone = phoneNamed(phoneId)
      if (s.t === 'invite') {
        // that phone is on (or being rung for) this call already, or the call is full
        if (legOf(phoneId) || legs.size >= MAX_ROOM_PHONES || legs.has(s.id)) return endKiosk(s.id, 'busy', phone)
        const delivered = deps.toPhone(phoneId, s)
        const pushed = deps.ringPush?.(phoneId, s.id, !!s.video) ?? false
        if (!delivered && !pushed) return endKiosk(s.id, 'unavailable', phone)
        const c: Call = { id: s.id, phone, caller: 'kiosk', status: 'ringing', timer: null, invite: s, waiting: !delivered, pushed }
        legs.set(c.id, c)
        ring(c)
        return
      }
      const c = legs.get(s.id)
      if (!c || c.phone.id !== phoneId) return
      if (s.t === 'accept') {
        if (c.caller !== 'phone' || c.status !== 'ringing') return
        if (c.timer) clearTimeout(c.timer)
        c.timer = null
        c.status = 'active'
        deps.toPhone(c.phone.id, s)
        return
      }
      // decline / end: tell the phone, and that leg is over
      deps.toPhone(c.phone.id, s)
      cancelRing(c)
      finish(c)
    },

    /** a phone sent a signal (POST /api/call) */
    fromPhone(phone: CallPhone, s: CallSignal): void {
      if (s.t === 'invite') {
        if (legs.size > 0) {
          deps.toPhone(phone.id, { t: 'end', id: s.id, reason: 'busy' })
          return
        }
        const c: Call = { id: s.id, phone, caller: 'phone', status: 'ringing', timer: null, invite: null, waiting: false, pushed: false }
        legs.set(c.id, c)
        deps.toKiosk(s, phone)
        ring(c)
        return
      }
      const c = legs.get(s.id)
      if (!c || c.phone.id !== phone.id) return
      if (s.t === 'accept') {
        if (c.caller !== 'kiosk' || c.status !== 'ringing') return
        if (c.timer) clearTimeout(c.timer)
        c.timer = null
        c.status = 'active'
        c.waiting = false
        deps.toKiosk(s, c.phone)
        return
      }
      deps.toKiosk(s, c.phone)
      finish(c)
    },

    /**
     * A phone's event stream opened: an invite still waiting for it (it was closed and rang
     * through Firebase; Answer opened the app) is handed over now.
     */
    phoneArrived(phoneId: string): void {
      const c = legOf(phoneId)
      if (!c || c.status !== 'ringing' || !c.invite || !c.waiting) return
      if (deps.toPhone(phoneId, c.invite)) c.waiting = false
    },

    /**
     * A phone's event stream closed. A ringing leg to or from it ends ("unavailable"), unless it
     * was rung through Firebase (it rings natively; the app may come back when answered). An
     * answered leg carries on (the audio is direct; a dead link ends it on the tablet's side).
     */
    phoneGone(phoneId: string): void {
      const c = legOf(phoneId)
      if (!c || c.status !== 'ringing') return
      if (deps.phones().some((p) => p.id === phoneId)) return
      if (c.caller === 'kiosk' && c.pushed) {
        // hand the invite over again when the app reconnects (its screen may have been reloaded)
        c.waiting = true
        return
      }
      endKiosk(c.id, 'unavailable', c.phone)
      finish(c)
    },

    /** every leg of the tablet's call, oldest first */
    legs(): { id: string; phone: CallPhone; status: 'ringing' | 'active' }[] {
      return [...legs.values()].map((c) => ({ id: c.id, phone: c.phone, status: c.status }))
    },

    /** the first (oldest) leg, or null when the tablet isn't on a call */
    current(): { id: string; phone: CallPhone; status: 'ringing' | 'active' } | null {
      const c = legs.values().next().value
      return c ? { id: c.id, phone: c.phone, status: c.status } : null
    }
  }
}

export type CallHub = ReturnType<typeof createCallHub>
