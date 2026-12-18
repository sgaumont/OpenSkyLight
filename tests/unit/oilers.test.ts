import { describe, expect, it } from 'vitest'
import { hockeyDay, parseOilersGame, periodLabel, resultLabel, reuseFor, IDLE_REFRESH_MS, LIVE_REFRESH_MS, type NhlScoreGameJson } from '@shared/oilers'
import { createOilersService } from '../../src/main/services/oilersService'

const other: NhlScoreGameJson = {
  id: 1,
  gameState: 'LIVE',
  gameScheduleState: 'OK',
  startTimeUTC: '2026-12-19T00:00:00Z',
  homeTeam: { abbrev: 'BOS', commonName: { default: 'Bruins' }, score: 1 },
  awayTeam: { abbrev: 'STL', commonName: { default: 'Blues' }, score: 0 }
}

function edm(over: Partial<NhlScoreGameJson> = {}): NhlScoreGameJson {
  return {
    id: 2026020583,
    gameState: 'FUT',
    gameScheduleState: 'OK',
    startTimeUTC: '2026-12-21T00:00:00Z',
    homeTeam: { abbrev: 'EDM', commonName: { default: 'Oilers' } },
    awayTeam: { abbrev: 'ANA', commonName: { default: 'Ducks' } },
    tvBroadcasts: [
      { network: 'SNW', countryCode: 'CA' },
      { network: 'Prime Video', countryCode: 'US' },
      { network: 'SNW', countryCode: 'CA' }
    ],
    ...over
  }
}

describe('parseOilersGame', () => {
  it('finds the Oilers among the day’s games, home', () => {
    const g = parseOilersGame({ games: [other, edm()] })!
    expect(g).toMatchObject({ state: 'pre', home: true, period: null, clock: null, tv: 'SNW' })
    expect(g.oilers).toMatchObject({ abbrev: 'EDM', name: 'Oilers', score: null })
    expect(g.opponent).toMatchObject({ abbrev: 'ANA', name: 'Ducks', score: null })
  })

  it('away games put the Oilers first too', () => {
    const g = parseOilersGame({
      games: [edm({ homeTeam: { abbrev: 'CGY', commonName: { default: 'Flames' } }, awayTeam: { abbrev: 'EDM', commonName: { default: 'Oilers' } } })]
    })!
    expect(g.home).toBe(false)
    expect(g.oilers.abbrev).toBe('EDM')
    expect(g.opponent.name).toBe('Flames')
  })

  it('live: score, period and a tidy clock', () => {
    const g = parseOilersGame({
      games: [
        edm({
          gameState: 'LIVE',
          homeTeam: { abbrev: 'EDM', score: 2 },
          awayTeam: { abbrev: 'ANA', score: 1 },
          periodDescriptor: { number: 2, periodType: 'REG' },
          clock: { timeRemaining: '08:21', running: true, inIntermission: false }
        })
      ]
    })!
    expect(g).toMatchObject({ state: 'live', period: '2nd', clock: '8:21', intermission: false })
    expect(g.oilers.score).toBe(2)
    expect(g.opponent.score).toBe(1)
  })

  it('intermission has no clock', () => {
    const g = parseOilersGame({
      games: [edm({ gameState: 'CRIT', periodDescriptor: { number: 1, periodType: 'REG' }, clock: { timeRemaining: '12:00', inIntermission: true } })]
    })!
    expect(g).toMatchObject({ state: 'live', period: '1st', clock: null, intermission: true })
  })

  it('final in overtime', () => {
    const g = parseOilersGame({
      games: [
        edm({
          gameState: 'OFF',
          homeTeam: { abbrev: 'EDM', score: 3 },
          awayTeam: { abbrev: 'ANA', score: 2 },
          periodDescriptor: { number: 4, periodType: 'OT' },
          gameOutcome: { lastPeriodType: 'OT' }
        })
      ]
    })!
    expect(g).toMatchObject({ state: 'final', endedIn: 'OT', clock: null })
    expect(resultLabel(g)).toBe('Win in OT')
  })

  it('no Oilers game, postponed, or an unknown state = nothing', () => {
    expect(parseOilersGame({ games: [other] })).toBeNull()
    expect(parseOilersGame({})).toBeNull()
    expect(parseOilersGame(null)).toBeNull()
    expect(parseOilersGame({ games: [edm({ gameScheduleState: 'PPD' })] })).toBeNull()
    expect(parseOilersGame({ games: [edm({ gameState: 'WHAT' })] })).toBeNull()
  })
})

describe('labels', () => {
  it('periods', () => {
    expect(periodLabel({ number: 3, periodType: 'REG' })).toBe('3rd')
    expect(periodLabel({ number: 4, periodType: 'OT' })).toBe('OT')
    expect(periodLabel({ number: 5, periodType: 'OT' })).toBe('2OT')
    expect(periodLabel({ number: 5, periodType: 'SO' })).toBe('SO')
    expect(periodLabel(undefined)).toBeNull()
  })

  it('results', () => {
    const base = { state: 'final' as const, endedIn: null }
    const t = (score: number) => ({ abbrev: 'X', name: 'X', score, logo: null })
    expect(resultLabel({ ...base, oilers: t(5), opponent: t(1) })).toBe('Win')
    expect(resultLabel({ ...base, oilers: t(1), opponent: t(5) })).toBe('Loss')
    expect(resultLabel({ ...base, endedIn: 'SO', oilers: t(2), opponent: t(3) })).toBe('SO loss')
    expect(resultLabel({ state: 'live', endedIn: null, oilers: t(2), opponent: t(3) })).toBeNull()
  })
})

describe('hockeyDay', () => {
  it('stays on the game’s date until 4 am', () => {
    const zone = 'America/Regina' // UTC−6 all year, like Alberta now
    expect(hockeyDay(Date.parse('2026-12-20T06:30:00Z'), zone)).toBe('2026-12-19') // 12:30 am
    expect(hockeyDay(Date.parse('2026-12-20T10:30:00Z'), zone)).toBe('2026-12-20') // 4:30 am
  })
})

describe('reuseFor', () => {
  const now = Date.parse('2026-12-20T20:00:00Z')
  const g = parseOilersGame({ games: [edm()] })!
  it('asks often only around and during a game', () => {
    expect(reuseFor(null, now)).toBe(IDLE_REFRESH_MS)
    expect(reuseFor(g, now)).toBe(IDLE_REFRESH_MS) // 4 h before
    expect(reuseFor(g, Date.parse('2026-12-20T23:45:00Z'))).toBe(LIVE_REFRESH_MS) // 15 min before
    expect(reuseFor({ ...g, state: 'live' }, now)).toBe(LIVE_REFRESH_MS)
    expect(reuseFor({ ...g, state: 'final' }, now)).toBe(IDLE_REFRESH_MS)
  })
})

describe('oilersService', () => {
  function setup(answers: (() => Response)[]) {
    let t = Date.parse('2026-12-20T20:00:00Z')
    const urls: string[] = []
    const doFetch = (async (url: string) => {
      urls.push(String(url))
      if (String(url).endsWith('.svg')) return new Response('<svg/>', { status: 200 })
      const next = answers.shift()
      if (!next) throw new Error('no more answers')
      return next()
    }) as unknown as typeof fetch
    const svc = createOilersService({ deviceTz: () => 'America/Regina', now: () => t, doFetch })
    return { svc, urls, tick: (ms: number) => (t += ms) }
  }
  const ok = (games: NhlScoreGameJson[]) => () => new Response(JSON.stringify({ games }), { status: 200 })

  it('asks for the hockey day and reuses the answer', async () => {
    const { svc, urls, tick } = setup([ok([edm()]), ok([edm({ gameState: 'LIVE' })])])
    const first = await svc.today()
    expect(first?.state).toBe('pre')
    expect(urls[0]).toBe('https://api-web.nhle.com/v1/score/2026-12-20')
    tick(60_000)
    expect((await svc.today())?.state).toBe('pre') // still reused (15 min on a quiet afternoon)
    expect(urls.filter((u) => u.includes('/score/'))).toHaveLength(1)
    tick(IDLE_REFRESH_MS)
    expect((await svc.today())?.state).toBe('live')
  })

  it('logos arrive as data: URLs on a later answer', async () => {
    const { svc } = setup([ok([edm()])])
    expect((await svc.today())?.oilers.logo).toBeNull()
    await new Promise((r) => setTimeout(r, 10))
    expect((await svc.today())?.oilers.logo).toMatch(/^data:image\/svg\+xml;base64,/)
  })

  it('keeps the last answer when the NHL fails', async () => {
    const { svc, tick } = setup([ok([edm()]), () => new Response('nope', { status: 503 })])
    expect((await svc.today())?.id).toBe(2026020583)
    tick(IDLE_REFRESH_MS)
    expect((await svc.today())?.id).toBe(2026020583)
  })
})
