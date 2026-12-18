import { NHL_API, hockeyDay, logoUrl, parseOilersGame, reuseFor, type NhlScoreJson, type OilersGameDto } from '@shared/oilers'
import { zoneFor } from '@shared/zones'

/**
 * Oilers game day for the screensaver card (v0.8.249). Asked only while the screensaver is up
 * (oilers:today), answers reused for 20 s during a game and 15 min otherwise, so the NHL is asked
 * a few times a day plus about 3 times a minute during a game. Logos are downloaded once per team and
 * sent as data: URLs (the renderer's CSP doesn't load remote pictures). Any failure keeps the last
 * answer for that day, or shows nothing.
 */
export function createOilersService(deps: {
  deviceTz: () => string
  now?: () => number
  doFetch?: typeof fetch
  onChange?: () => void
}) {
  const now = deps.now ?? Date.now
  const doFetch = deps.doFetch ?? fetch
  let cached: { day: string; at: number; value: OilersGameDto | null } | null = null
  let inFlight: Promise<OilersGameDto | null> | null = null
  const logos = new Map<string, string | null>()
  const logosInFlight = new Set<string>()

  function withLogos(g: OilersGameDto | null): OilersGameDto | null {
    if (!g) return null
    return {
      ...g,
      oilers: { ...g.oilers, logo: logoNow(g.oilers.abbrev) },
      opponent: { ...g.opponent, logo: logoNow(g.opponent.abbrev) }
    }
  }

  function logoNow(abbrev: string): string | null {
    if (logos.has(abbrev)) return logos.get(abbrev) ?? null
    if (!logosInFlight.has(abbrev)) {
      logosInFlight.add(abbrev)
      void (async () => {
        let data: string | null = null
        try {
          const res = await doFetch(logoUrl(abbrev), { signal: AbortSignal.timeout(10_000) })
          if (res.ok) {
            const bytes = Buffer.from(await res.arrayBuffer())
            if (bytes.length > 0 && bytes.length < 200_000) data = `data:image/svg+xml;base64,${bytes.toString('base64')}`
          }
        } catch {
          data = null
        }
        logos.set(abbrev, data)
        logosInFlight.delete(abbrev)
        if (data) deps.onChange?.()
      })()
    }
    return null
  }

  async function ask(day: string): Promise<OilersGameDto | null> {
    const res = await doFetch(`${NHL_API}/score/${day}`, {
      headers: { 'User-Agent': 'OpenSkyLight' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) throw new Error(`NHL ${res.status}`)
    return parseOilersGame((await res.json()) as NhlScoreJson)
  }

  async function today(): Promise<OilersGameDto | null> {
    const t = now()
    const day = hockeyDay(t, zoneFor(deps.deviceTz()))
    if (cached && cached.day === day && t - cached.at < reuseFor(cached.value, t)) return withLogos(cached.value)
    if (!inFlight) {
      inFlight = ask(day)
        .then((value) => {
          cached = { day, at: now(), value }
          return value
        })
        .catch((err) => {
          console.warn('[oilers]', err instanceof Error ? err.message : err)
          // keep the last answer for the same day; try again in a minute
          const keep = cached && cached.day === day ? cached.value : null
          cached = { day, at: now() - Math.max(0, reuseFor(keep, now()) - 60_000), value: keep }
          return keep
        })
        .finally(() => {
          inFlight = null
        })
    }
    return withLogos(await inFlight)
  }

  return { today }
}

export type OilersService = ReturnType<typeof createOilersService>
