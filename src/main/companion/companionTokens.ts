import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { SettingsService } from '../services/settingsService'

const STORE_KEY = 'companion.tokens.v1'
/** Oldest pairings are pruned past this — a household has nowhere near 20 phones. */
const MAX_TOKENS = 20
/**
 * v0.8.224: calls-only pairings (the grandparents' phones) live under their own key, so an older
 * tablet build doesn't know them at all (it refuses them) instead of reading them as full ones.
 */
const CALLS_KEY = 'companion.callTokens.v1'
const MAX_CALLS = 20
/** A calls-only phone's name, as typed on the tablet ("Grandma") */
export const CALLS_NAME_MAX = 40

/** What a pairing token lets a phone do. */
export type CompanionGrant = { scope: 'full' } | { scope: 'calls'; id: string; name: string }

/** A calls-only pairing, as the tablet's Settings lists it. */
export interface CallsOnlyPairing {
  id: string
  name: string
  createdAt: string
}

interface CallsEntry extends CallsOnlyPairing {
  /** sha256 of the token */
  h: string
}

const HEX_64 = /^[0-9a-f]{64}$/

/**
 * Pairing tokens for the companion web app. Only sha256 hashes are stored
 * (the PIN pattern); the plaintext token exists once, inside the QR URL the
 * parent scans. A 256-bit random token needs no stretching — sha256 +
 * timingSafeEqual is the right tool here, scrypt is for low-entropy PINs.
 *
 * Two kinds (v0.8.224): a full pairing (the family's phones: everything the companion offers) and
 * a calls-only one with a name (the grandparents: calling the tablet and being called, nothing
 * else). The server decides what each may do from `check()`.
 */
export function createCompanionTokens(settings: Pick<SettingsService, 'getRaw' | 'setRaw' | 'deleteRaw'>) {
  function readHashes(): string[] {
    const raw = settings.getRaw(STORE_KEY)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.filter((h) => typeof h === 'string') : []
    } catch {
      return []
    }
  }

  function readCalls(): CallsEntry[] {
    const raw = settings.getRaw(CALLS_KEY)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter(
        (e): e is CallsEntry =>
          !!e &&
          typeof e === 'object' &&
          typeof (e as CallsEntry).id === 'string' &&
          typeof (e as CallsEntry).name === 'string' &&
          typeof (e as CallsEntry).createdAt === 'string' &&
          typeof (e as CallsEntry).h === 'string' &&
          HEX_64.test((e as CallsEntry).h)
      )
    } catch {
      return []
    }
  }

  const hashOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

  /** constant-time: does `candidate` (raw sha256) equal the stored hex hash? */
  const same = (stored: string, candidate: Buffer): boolean => {
    const buf = Buffer.from(stored, 'hex')
    return buf.length === candidate.length && timingSafeEqual(buf, candidate)
  }

  /** Mint a new token; returns the plaintext exactly once. Older pairings stay valid. */
  function issue(): string {
    const token = randomBytes(32).toString('base64url')
    const hashes = [...readHashes(), hashOf(token)].slice(-MAX_TOKENS)
    settings.setRaw(STORE_KEY, JSON.stringify(hashes))
    return token
  }

  /** A calls-only pairing for one phone, named on the tablet. The token comes back exactly once. */
  function issueCalls(name: string): { id: string; token: string } {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, CALLS_NAME_MAX)
    if (!clean) throw new Error('A calls-only phone needs a name')
    const token = randomBytes(32).toString('base64url')
    const id = randomBytes(8).toString('hex')
    const entries = [...readCalls(), { id, name: clean, createdAt: new Date().toISOString(), h: hashOf(token) }].slice(-MAX_CALLS)
    settings.setRaw(CALLS_KEY, JSON.stringify(entries))
    return { id, token }
  }

  /** What this token may do, or null when it isn't (or is no longer) a pairing. */
  function check(token: string): CompanionGrant | null {
    if (typeof token !== 'string' || token.length === 0 || token.length > 128) return null
    const candidate = Buffer.from(hashOf(token), 'hex')
    // every stored hash is compared (no early exit), full ones and calls-only ones alike
    let full = false
    for (const stored of readHashes()) if (same(stored, candidate)) full = true
    let calls: CallsEntry | null = null
    for (const e of readCalls()) if (same(e.h, candidate)) calls = e
    if (full) return { scope: 'full' }
    return calls ? { scope: 'calls', id: calls.id, name: calls.name } : null
  }

  /** A full pairing (the family's phones)? Calls-only tokens are not. */
  function verify(token: string): boolean {
    return check(token)?.scope === 'full'
  }

  /** Unpair every FULL pairing. Calls-only phones stay (they have their own Remove, one by one). */
  function revokeAll(): void {
    settings.deleteRaw(STORE_KEY)
  }

  /** how many full pairings */
  function count(): number {
    return readHashes().length
  }

  /** the calls-only pairings, oldest first (no hashes) */
  function listCalls(): CallsOnlyPairing[] {
    return readCalls().map(({ id, name, createdAt }) => ({ id, name, createdAt }))
  }

  /** remove one calls-only pairing: that phone can't reach the tablet any more */
  function removeCalls(id: string): boolean {
    const entries = readCalls()
    const kept = entries.filter((e) => e.id !== id)
    if (kept.length === entries.length) return false
    settings.setRaw(CALLS_KEY, JSON.stringify(kept))
    return true
  }

  return { issue, issueCalls, check, verify, revokeAll, count, listCalls, removeCalls }
}

export type CompanionTokens = ReturnType<typeof createCompanionTokens>
