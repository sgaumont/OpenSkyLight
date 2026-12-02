import type { CallPhone } from '@shared/calls'

/** What the phone book needs from settings (raw, never sent to the screen: it holds push tokens). */
export interface RawStore {
  getRaw: (key: string) => string | null
  setRaw: (key: string, value: string) => void
}

interface Entry {
  name: string
  /** the phone's Firebase token: lets the tablet ring it with the app closed */
  push: string | null
  seen: number
  /** v0.8.224: a calls-only phone (the grandparents'): rings say "Family", no Add in group calls */
  callsOnly?: boolean
}

const KEY = 'calls.phones'
/** a phone not heard from in this long is dropped from the list */
const FORGET_MS = 60 * 24 * 60 * 60 * 1000
/** FCM tokens are long base64url-ish strings with a colon */
export const PUSH_TOKEN_RE = /^[A-Za-z0-9_:.-]{20,4096}$/

/**
 * Every phone that has opened Family Skyview (v0.8.215), so the tablet can call one whose app is
 * closed: the name it last used and its Firebase token. Kept in settings (raw).
 */
export function createPhoneBook(store: RawStore, now: () => number = Date.now) {
  let phones: Record<string, Entry> = {}
  try {
    const v = JSON.parse(store.getRaw(KEY) ?? '{}') as unknown
    if (v && typeof v === 'object') phones = v as Record<string, Entry>
  } catch {
    phones = {}
  }

  function save(): void {
    store.setRaw(KEY, JSON.stringify(phones))
  }

  function prune(): boolean {
    let changed = false
    for (const [id, e] of Object.entries(phones)) {
      if (now() - e.seen > FORGET_MS) {
        delete phones[id]
        changed = true
      }
    }
    return changed
  }

  return {
    /** a phone said hello (event stream or a call signal); push = its token when it sent one */
    note(phone: CallPhone, push: string | null): void {
      const e = phones[phone.id]
      const token = push && PUSH_TOKEN_RE.test(push) ? push : (e?.push ?? null)
      // the day it was seen is enough: don't write on every reconnect
      const stale = !e || now() - e.seen > 12 * 60 * 60 * 1000
      const callsOnly = !!phone.callsOnly
      if (e && e.name === phone.name && e.push === token && !!e.callsOnly === callsOnly && !stale) return
      phones[phone.id] = { name: phone.name, push: token, seen: now(), ...(callsOnly ? { callsOnly: true } : {}) }
      prune()
      save()
    },
    /** FCM says that token is dead (app uninstalled / data cleared) */
    dropPush(id: string): void {
      const e = phones[id]
      if (!e?.push) return
      e.push = null
      save()
    },
    get(id: string): (CallPhone & { push: string | null }) | null {
      const e = phones[id]
      return e ? { id, name: e.name, push: e.push, ...(e.callsOnly ? { callsOnly: true } : {}) } : null
    },
    /** when this phone last reached the tablet (ms; to within a day), or null when never */
    lastSeen(id: string): number | null {
      return phones[id]?.seen ?? null
    },
    list(): (CallPhone & { push: string | null })[] {
      if (prune()) save()
      return Object.entries(phones).map(([id, e]) => ({ id, name: e.name, push: e.push, ...(e.callsOnly ? { callsOnly: true } : {}) }))
    },
    /** v0.8.224: a calls-only phone's pairing was removed: it can't be rung or listed any more */
    forget(id: string): void {
      if (!phones[id]) return
      delete phones[id]
      save()
    }
  }
}

export type PhoneBook = ReturnType<typeof createPhoneBook>
