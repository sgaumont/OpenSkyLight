import { describe, expect, it } from 'vitest'
import { activeReminder, binsLabel, kindsOf, parseBinFeed, upcomingPickups } from '../../src/shared/bins'

// shaped like a ReCollect feed (made-up place)
const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'X-WR-CALNAME:Somewhere\\, Town',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261203',
  'SUMMARY:Recycling and garbage',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261210',
  'SUMMARY:Recycling and food scr',
  ' aps',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261126',
  'SUMMARY:Recycling\\, food scraps\\, and garbage',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART:20261217T070000Z',
  'SUMMARY:Yard waste',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n')

describe('bin day (v0.8.204)', () => {
  it('reads the pickups, soonest first, with folded lines and escapes undone', () => {
    const p = parseBinFeed(FEED)
    expect(p.map((x) => [x.date, x.title])).toEqual([
      ['2026-11-26', 'Recycling, food scraps, and garbage'],
      ['2026-12-03', 'Recycling and garbage'],
      ['2026-12-10', 'Recycling and food scraps'],
      ['2026-12-17', 'Yard waste']
    ])
    expect(p[0].kinds).toEqual(['garbage', 'recycling', 'food'])
    expect(parseBinFeed('not a calendar')).toEqual([])
  })

  it('names the bins', () => {
    expect(kindsOf('Recycling and food scraps')).toEqual(['recycling', 'food'])
    expect(kindsOf('Garbage')).toEqual(['garbage'])
    expect(kindsOf('Collection day')).toEqual(['garbage'])
    expect(binsLabel(['garbage', 'recycling'])).toBe('Garbage + Recycling')
    expect(binsLabel(['garbage', 'recycling', 'food'])).toBe('Garbage, Recycling + Food scraps')
  })

  it('reminds from the evening before and never clears itself until answered', () => {
    const p = parseBinFeed(FEED)
    const at = (date: string, h: number, m = 0) => ({ date, minutes: h * 60 + m })
    expect(activeReminder(p, at('2026-12-02', 17, 59), '18:00', { '2026-11-26': {} })).toBeNull()
    expect(activeReminder(p, at('2026-12-02', 18), '18:00', {})?.date).toBe('2026-12-03')
    // overnight, the pickup morning and after: still up
    expect(activeReminder(p, at('2026-12-03', 7), '18:00', {})?.date).toBe('2026-12-03')
    expect(activeReminder(p, at('2026-12-05', 12), '18:00', {})?.date).toBe('2026-12-03')
    // answered: gone
    expect(activeReminder(p, at('2026-12-03', 7), '18:00', { '2026-12-03': { personId: 'kid' } })).toBeNull()
    // never answered: the next one takes over when it starts
    expect(activeReminder(p, at('2026-12-09', 18, 30), '18:00', {})?.date).toBe('2026-12-10')
  })

  it('lists what is coming', () => {
    expect(upcomingPickups(parseBinFeed(FEED), '2026-12-03', 2).map((x) => x.date)).toEqual(['2026-12-03', '2026-12-10'])
  })
})
