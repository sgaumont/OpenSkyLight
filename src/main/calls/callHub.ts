import { CALL_TIMEOUT_MS, type CallEndReason, type CallPhone, type CallSignal } from '@shared/calls'

interface Call {
  id: string
  phone: CallPhone
  caller: 'kiosk' | 'phone'
  status: 'ringing' | 'active'
  timer: ReturnType<typeof setTimeout> | null
}

export interface CallHubDeps {
  /** to the tablet's screen (push:call) */
  toKiosk: (signal: CallSignal, phone: CallPhone) => void
  /** to one phone's event stream; false when that phone isn't connected */
  toPhone: (phoneId: string, signal: CallSignal) => boolean
  /** the phones with the app open */
  phones: () => CallPhone[]
  timeoutMs?: number
}

/**
 * One call at a time between the tablet and a phone (v0.8.214). The hub relays the signals, says
 * "busy" to a second caller, and ends a call nobody answers after CALL_TIMEOUT_MS (both ends
 * hear "no answer"), so the next call can start at once.
 */
export function createCallHub(deps: CallHubDeps) {
  let call: Call | null = null
  const timeoutMs = deps.timeoutMs ?? CALL_TIMEOUT_MS

  function finish(): void {
    if (call?.timer) clearTimeout(call.timer)
    call = null
  }

  function ring(c: Call): void {
    c.timer = setTimeout(() => {
      if (call !== c || c.status !== 'ringing') return
      const end: CallSignal = { t: 'end', id: c.id, reason: 'no-answer' }
      deps.toKiosk(end, c.phone)
      deps.toPhone(c.phone.id, end)
      finish()
    }, timeoutMs)
  }

  function endKiosk(id: string, reason: CallEndReason, phone: CallPhone): void {
    deps.toKiosk({ t: 'end', id, reason }, phone)
  }

  return {
    /** the tablet's screen sent a signal for `phoneId` */
    fromKiosk(phoneId: string, s: CallSignal): void {
      const phone = deps.phones().find((p) => p.id === phoneId) ?? { id: phoneId, name: 'Phone' }
      if (s.t === 'invite') {
        if (call) return endKiosk(s.id, 'busy', phone)
        if (!deps.toPhone(phoneId, s)) return endKiosk(s.id, 'unavailable', phone)
        call = { id: s.id, phone, caller: 'kiosk', status: 'ringing', timer: null }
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
      finish()
    },

    /** a phone sent a signal (POST /api/call) */
    fromPhone(phone: CallPhone, s: CallSignal): void {
      if (s.t === 'invite') {
        if (call) {
          deps.toPhone(phone.id, { t: 'end', id: s.id, reason: 'busy' })
          return
        }
        call = { id: s.id, phone, caller: 'phone', status: 'ringing', timer: null }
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
        deps.toKiosk(s, call.phone)
        return
      }
      deps.toKiosk(s, call.phone)
      finish()
    },

    /**
     * A phone's event stream closed. A ringing call to or from it ends ("unavailable"); an
     * answered one carries on (the audio is direct; a dead link ends it on the tablet's side).
     */
    phoneGone(phoneId: string): void {
      if (!call || call.phone.id !== phoneId || call.status !== 'ringing') return
      if (deps.phones().some((p) => p.id === phoneId)) return
      endKiosk(call.id, 'unavailable', call.phone)
      finish()
    },

    current(): { id: string; phone: CallPhone; status: 'ringing' | 'active' } | null {
      return call ? { id: call.id, phone: call.phone, status: call.status } : null
    }
  }
}

export type CallHub = ReturnType<typeof createCallHub>
