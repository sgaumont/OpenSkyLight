import { CALL_TIMEOUT_MS, type CallEndReason, type CallPhone, type CallSignal } from '@shared/calls'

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
 * One call at a time between the tablet and a phone (v0.8.214). The hub relays the signals, says
 * "busy" to a second caller, and ends a call nobody answers after CALL_TIMEOUT_MS (both ends
 * hear "no answer"), so the next call can start at once.
 *
 * v0.8.215: the tablet can call a phone whose app is closed. The phone is rung through Firebase
 * (always, when it can be: the open app silences the native ring itself), and the invite waits
 * here until the phone's app connects its event stream (Answer opens it), then it's handed over.
 */
export function createCallHub(deps: CallHubDeps) {
  let call: Call | null = null
  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS

  function finish(): void {
    if (call?.timer) clearTimeout(call.timer)
    call = null
  }

  /** the phone's native ring has to stop (the call ended before it was answered) */
  function cancelRing(c: Call): void {
    if (c.pushed && c.status === 'ringing') deps.cancelPush?.(c.phone.id, c.id)
  }

  function ring(c: Call): void {
    c.timer = setTimeout(() => {
      if (call !== c || c.status !== 'ringing') return
      const end: CallSignal = { t: 'end', id: c.id, reason: 'no-answer' }
      deps.toKiosk(end, c.phone)
      deps.toPhone(c.phone.id, end)
      cancelRing(c)
      finish()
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
        if (call) return endKiosk(s.id, 'busy', phone)
        const delivered = deps.toPhone(phoneId, s)
        const pushed = deps.ringPush?.(phoneId, s.id, !!s.video) ?? false
        if (!delivered && !pushed) return endKiosk(s.id, 'unavailable', phone)
        call = { id: s.id, phone, caller: 'kiosk', status: 'ringing', timer: null, invite: s, waiting: !delivered, pushed }
        ring(call)
        return
      }
      if (!call || call.id !== s.id) return
      if (s.t === 'accept') {
        if (call.caller !== 'phone' || call.status !== 'ringing') return
        if (call.timer) clearTimeout(call.timer)
        call.timer = null
        call.status = 'active'
        deps.toPhone(call.phone.id, s)
        return
      }
      // decline / end: tell the phone, and the line is free
      deps.toPhone(call.phone.id, s)
      cancelRing(call)
      finish()
    },

    /** a phone sent a signal (POST /api/call) */
    fromPhone(phone: CallPhone, s: CallSignal): void {
      if (s.t === 'invite') {
        if (call) {
          deps.toPhone(phone.id, { t: 'end', id: s.id, reason: 'busy' })
          return
        }
        call = { id: s.id, phone, caller: 'phone', status: 'ringing', timer: null, invite: null, waiting: false, pushed: false }
        deps.toKiosk(s, phone)
        ring(call)
        return
      }
      if (!call || call.id !== s.id || call.phone.id !== phone.id) return
      if (s.t === 'accept') {
        if (call.caller !== 'kiosk' || call.status !== 'ringing') return
        if (call.timer) clearTimeout(call.timer)
        call.timer = null
        call.status = 'active'
        call.waiting = false
        deps.toKiosk(s, call.phone)
        return
      }
      deps.toKiosk(s, call.phone)
      finish()
    },

    /**
     * A phone's event stream opened: an invite still waiting for it (it was closed and rang
     * through Firebase; Answer opened the app) is handed over now.
     */
    phoneArrived(phoneId: string): void {
      if (!call || call.phone.id !== phoneId || call.status !== 'ringing' || !call.invite || !call.waiting) return
      if (deps.toPhone(phoneId, call.invite)) call.waiting = false
    },

    /**
     * A phone's event stream closed. A ringing call to or from it ends ("unavailable"), unless it
     * was rung through Firebase (it rings natively; the app may come back when answered). An
     * answered call carries on (the audio is direct; a dead link ends it on the tablet's side).
     */
    phoneGone(phoneId: string): void {
      if (!call || call.phone.id !== phoneId || call.status !== 'ringing') return
      if (deps.phones().some((p) => p.id === phoneId)) return
      if (call.caller === 'kiosk' && call.pushed) {
        // hand the invite over again when the app reconnects (its screen may have been reloaded)
        call.waiting = true
        return
      }
      endKiosk(call.id, 'unavailable', call.phone)
      finish()
    },

    current(): { id: string; phone: CallPhone; status: 'ringing' | 'active' } | null {
      return call ? { id: call.id, phone: call.phone, status: call.status } : null
    }
  }
}

export type CallHub = ReturnType<typeof createCallHub>
