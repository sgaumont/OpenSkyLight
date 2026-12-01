import { describe, expect, it } from 'vitest'
import { keepTabOnWake, landingTab, switchNow, type RoutineSwitchInput } from '../../src/shared/routineSwitch'

const at = (h: number, m = 0): number => h * 60 + m
const base: RoutineSwitchInput = {
  nowMinutes: at(7),
  weekday: 2, // Tuesday
  today: '2026-12-01',
  routines: { autoSwitch: true, pmAt: '18:30' },
  sleep: { enabled: true, end: '06:45' },
  amShownOn: null
}

describe('AM / PM tab switching (v0.8.200)', () => {
  it('lands on AM the first time on a weekday morning, from wake-up time until noon', () => {
    expect(landingTab({ ...base, nowMinutes: at(6, 44) })).toBeNull()
    expect(landingTab({ ...base, nowMinutes: at(6, 45) })).toBe('am')
    expect(landingTab({ ...base, nowMinutes: at(11, 59) })).toBe('am')
    expect(landingTab({ ...base, nowMinutes: at(12) })).toBeNull()
    expect(landingTab({ ...base, amShownOn: '2026-12-01' })).toBeNull()
    expect(landingTab({ ...base, amShownOn: '2026-11-30' })).toBe('am')
  })

  it('from 4:00 when the sleep screen is off', () => {
    expect(landingTab({ ...base, nowMinutes: at(4), sleep: { enabled: false, end: '06:45' } })).toBe('am')
    expect(landingTab({ ...base, nowMinutes: at(3, 59), sleep: { enabled: false, end: '06:45' } })).toBeNull()
  })

  it('lands on PM all evening from the set time', () => {
    expect(landingTab({ ...base, nowMinutes: at(18, 29) })).toBeNull()
    expect(landingTab({ ...base, nowMinutes: at(18, 30), amShownOn: '2026-12-01' })).toBe('pm')
    expect(landingTab({ ...base, nowMinutes: at(23, 50) })).toBe('pm')
  })

  it('never on weekends, or when switched off', () => {
    expect(landingTab({ ...base, weekday: 6 })).toBeNull()
    expect(landingTab({ ...base, weekday: 7, nowMinutes: at(19) })).toBeNull()
    expect(landingTab({ ...base, routines: { autoSwitch: false, pmAt: '18:30' } })).toBeNull()
  })

  it('while in use, switches to PM only once an evening', () => {
    expect(switchNow({ ...base, nowMinutes: at(18, 30), pmShownOn: null })).toBe('pm')
    expect(switchNow({ ...base, nowMinutes: at(19), pmShownOn: '2026-12-01' })).toBeNull()
    expect(switchNow({ ...base, nowMinutes: at(7), pmShownOn: null })).toBe('am')
  })
})

describe('waking before 9:00 on an AM-routine day (v0.8.203)', () => {
  it('keeps the tab before 9:00 when today has AM routines, not otherwise', () => {
    expect(keepTabOnWake(at(7, 30), true)).toBe(true)
    expect(keepTabOnWake(at(8, 59), true)).toBe(true)
    expect(keepTabOnWake(at(9), true)).toBe(false)
    expect(keepTabOnWake(at(7, 30), false)).toBe(false)
  })
})
