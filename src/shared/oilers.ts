import { DateTime, type Zone } from 'luxon'

/**
 * Oilers game day on the screensaver (v0.8.249). One free, keyless NHL call a check:
 * `api-web.nhle.com/v1/score/<date>` lists every game that day with its state, score, period and
 * clock — before, during and after the game. Only the Oilers' game is kept.
 */

export const NHL_API = 'https://api-web.nhle.com/v1'
export const OILERS = 'EDM'

/** Dark-background team logo (the card is dark), fetched by main and sent as a data: URL. */
export function logoUrl(abbrev: string): string {
  return `https://assets.nhle.com/logos/nhl/svg/${abbrev}_dark.svg`
}

export type OilersGameState = 'pre' | 'live' | 'final'

export interface OilersTeamLine {
  abbrev: string
  /** "Ducks" */
  name: string
  score: number | null
  /** data: URL, or null until it's downloaded (the card shows the abbreviation) */
  logo: string | null
}

export interface OilersGameDto {
  id: number
  state: OilersGameState
  /** ISO start time (UTC) */
  start: string
  /** true = in Edmonton (vs), false = away (@) */
  home: boolean
  oilers: OilersTeamLine
  opponent: OilersTeamLine
  /** "1st", "2nd", "3rd", "OT", "2OT", "SO"; null before the game */
  period: string | null
  /** "12:34" left in the period; null before, after, in a shootout or between periods */
  clock: string | null
  intermission: boolean
  /** how a final game ended: null = regulation */
  endedIn: 'OT' | 'SO' | null
  /** Canadian TV, e.g. "SN1" or "SNW · TVAS"; null when none listed */
  tv: string | null
}

// ---- the NHL's JSON (only what's read) ----
interface TeamJson {
  abbrev?: string
  name?: { default?: string }
  commonName?: { default?: string }
  score?: number
}
interface PeriodJson {
  number?: number
  periodType?: string
}
export interface NhlScoreGameJson {
  id?: number
  gameState?: string
  gameScheduleState?: string
  startTimeUTC?: string
  homeTeam?: TeamJson
  awayTeam?: TeamJson
  periodDescriptor?: PeriodJson
  clock?: { timeRemaining?: string; running?: boolean; inIntermission?: boolean }
  gameOutcome?: { lastPeriodType?: string }
  tvBroadcasts?: { network?: string; countryCode?: string }[]
}
export interface NhlScoreJson {
  games?: NhlScoreGameJson[]
}

/** NHL game states: FUT/PRE before, LIVE/CRIT on, FINAL/OFF over. Anything else (unknown) = null. */
export function gameState(s: string | undefined): OilersGameState | null {
  if (s === 'FUT' || s === 'PRE') return 'pre'
  if (s === 'LIVE' || s === 'CRIT') return 'live'
  if (s === 'FINAL' || s === 'OFF') return 'final'
  return null
}

const ORDINAL = ['', '1st', '2nd', '3rd']

/** "1st" / "2nd" / "3rd", "OT" (or "2OT" in the playoffs), "SO". */
export function periodLabel(pd: PeriodJson | undefined): string | null {
  if (!pd?.number) return null
  if (pd.periodType === 'SO') return 'SO'
  if (pd.periodType === 'OT') {
    const ot = pd.number - 3
    return ot > 1 ? `${ot}OT` : 'OT'
  }
  return ORDINAL[pd.number] ?? `P${pd.number}`
}

/** "08:21" → "8:21" */
function tidyClock(t: string | undefined): string | null {
  if (!t) return null
  return t.replace(/^0(\d:)/, '$1')
}

function teamLine(t: TeamJson | undefined, withScore: boolean): OilersTeamLine {
  return {
    abbrev: t?.abbrev ?? '?',
    name: t?.commonName?.default ?? t?.name?.default ?? t?.abbrev ?? '',
    score: withScore && typeof t?.score === 'number' ? t.score : null,
    logo: null
  }
}

/** The Oilers' game in a /score/<date> answer, or null (no game, postponed/cancelled, unknown state). */
export function parseOilersGame(json: NhlScoreJson | null | undefined, team = OILERS): OilersGameDto | null {
  const g = json?.games?.find((x) => x.homeTeam?.abbrev === team || x.awayTeam?.abbrev === team)
  if (!g || typeof g.id !== 'number' || !g.startTimeUTC) return null
  if (g.gameScheduleState && g.gameScheduleState !== 'OK') return null
  const state = gameState(g.gameState)
  if (!state) return null
  const home = g.homeTeam?.abbrev === team
  const withScore = state !== 'pre'
  const us = teamLine(home ? g.homeTeam : g.awayTeam, withScore)
  const them = teamLine(home ? g.awayTeam : g.homeTeam, withScore)
  const intermission = state === 'live' && g.clock?.inIntermission === true
  const period = state === 'pre' ? null : periodLabel(g.periodDescriptor)
  const shootout = g.periodDescriptor?.periodType === 'SO'
  const clock = state === 'live' && !intermission && !shootout ? tidyClock(g.clock?.timeRemaining) : null
  const last = g.gameOutcome?.lastPeriodType ?? g.periodDescriptor?.periodType
  const endedIn = state === 'final' && (last === 'OT' || last === 'SO') ? last : null
  const networks = [...new Set((g.tvBroadcasts ?? []).filter((b) => b.countryCode === 'CA' && b.network).map((b) => b.network!))]
  return {
    id: g.id,
    state,
    start: g.startTimeUTC,
    home,
    oilers: us,
    opponent: them,
    period,
    clock,
    intermission,
    endedIn,
    tv: networks.length > 0 ? networks.slice(0, 2).join(' · ') : null
  }
}

/**
 * Which day's games to show: the date 4 hours ago, so a late game and its final score stay up past
 * midnight and the next game day starts at 4 am.
 */
export const DAY_ROLLOVER_HOURS = 4
export function hockeyDay(nowMs: number, zone: Zone | string): string {
  return DateTime.fromMillis(nowMs, { zone }).minus({ hours: DAY_ROLLOVER_HOURS }).toISODate()!
}

/** How long main reuses an answer: 20 s while the game is on or about to start, 15 min otherwise. */
export const LIVE_REFRESH_MS = 20_000
export const IDLE_REFRESH_MS = 15 * 60_000
export function reuseFor(game: OilersGameDto | null, nowMs: number): number {
  if (!game) return IDLE_REFRESH_MS
  if (game.state === 'live') return LIVE_REFRESH_MS
  if (game.state === 'pre' && Date.parse(game.start) - nowMs < 30 * 60_000) return LIVE_REFRESH_MS
  return IDLE_REFRESH_MS
}

/** The card's result word for a final: "Win" / "Loss" / "OT loss" / "Win (SO)". */
export function resultLabel(g: Pick<OilersGameDto, 'state' | 'oilers' | 'opponent' | 'endedIn'>): string | null {
  if (g.state !== 'final' || g.oilers.score == null || g.opponent.score == null) return null
  const won = g.oilers.score > g.opponent.score
  if (won) return g.endedIn ? `Win in ${g.endedIn}` : 'Win'
  return g.endedIn ? `${g.endedIn} loss` : 'Loss'
}
