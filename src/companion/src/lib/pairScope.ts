import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { CALLS_ONLY_HOME_NAME, HOME_NAME } from '@shared/calls'

/**
 * What this phone's pairing allows (v0.8.224): 'full' (the family's phones: the whole app) or
 * 'calls' (the grandparents': only calling the tablet and being called). The tablet decides it
 * (GET /api/me at pairing; a 403 CALLS_ONLY from it later), this only remembers it so the app opens
 * on the right screen. `home` is what the tablet is called here: "Home", or "Family" when calls-only.
 */
export type PairScope = 'full' | 'calls'

const SCOPE_KEY = 'osl.pairScope'
const HOME_KEY = 'osl.homeName'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

interface ScopeState {
  scope: PairScope
  home: string
  /** a fresh pairing link was just opened and the tablet hasn't said which kind yet (show nothing) */
  checking: boolean
}

function initial(): ScopeState {
  const scope: PairScope = read(SCOPE_KEY) === 'calls' ? 'calls' : 'full'
  const home = read(HOME_KEY)?.trim().slice(0, 40) || (scope === 'calls' ? CALLS_ONLY_HOME_NAME : HOME_NAME)
  return { scope, home, checking: false }
}

export const pairScope = createStore<ScopeState>(initial)

/** wait for the tablet's answer before showing either app (a link just opened in the browser) */
export function setScopeChecking(checking: boolean): void {
  pairScope.setState({ checking })
}

export function setPairScope(scope: PairScope, home?: string): void {
  const name = home?.trim().slice(0, 40) || (scope === 'calls' ? CALLS_ONLY_HOME_NAME : HOME_NAME)
  try {
    localStorage.setItem(SCOPE_KEY, scope)
    localStorage.setItem(HOME_KEY, name)
  } catch {
    // private mode: this session still knows
  }
  pairScope.setState({ scope, home: name })
}

/** unpaired: back to the full app's pairing screen */
export function clearPairScope(): void {
  try {
    localStorage.removeItem(SCOPE_KEY)
    localStorage.removeItem(HOME_KEY)
  } catch {
    // nothing stored
  }
  pairScope.setState({ scope: 'full', home: HOME_NAME })
}

export function usePairScope<T>(pick: (s: ScopeState) => T): T {
  return useStore(pairScope, pick)
}
