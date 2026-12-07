import { describe, expect, it } from 'vitest'
import { choresDue, showEveningSummary, showMorningSummary, summaryWindow } from '../../src/shared/morningSummary'
import type { DayChecklistDto, DayChoreDto, PersonDto } from '../../src/shared/types'

const at = (h: number, m = 0): number => h * 60 + m
const sleep = { enabled: true, end: '06:45' }

describe('morning summary on the screensaver (v0.8.197)', () => {
  it('shows from wake-up time until 9:00', () => {
    expect(showMorningSummary(at(6, 44), sleep, null, '2026-12-01')).toBe(false)
    expect(showMorningSummary(at(6, 45), sleep, null, '2026-12-01')).toBe(true)
    expect(showMorningSummary(at(8, 59), sleep, null, '2026-12-01')).toBe(true)
    expect(showMorningSummary(at(9, 0), sleep, null, '2026-12-01')).toBe(false)
    expect(showMorningSummary(at(21, 0), sleep, null, '2026-12-01')).toBe(false)
  })

  it('starts at 6:00 when the sleep screen is off, and never when waking after 9', () => {
    expect(showMorningSummary(at(6, 0), { enabled: false, end: '06:45' }, null, '2026-12-01')).toBe(true)
    expect(showMorningSummary(at(5, 59), { enabled: false, end: '06:45' }, null, '2026-12-01')).toBe(false)
    expect(showMorningSummary(at(9, 30), { enabled: true, end: '09:15' }, null, '2026-12-01')).toBe(false)
  })

  it('a tap puts it away for the rest of that morning only', () => {
    expect(showMorningSummary(at(7), sleep, '2026-12-01', '2026-12-01')).toBe(false)
    expect(showMorningSummary(at(7), sleep, '2026-11-30', '2026-12-01')).toBe(true)
  })

  const person = (id: string, role: 'child' | 'parent', sortOrder: number): PersonDto => ({ id, name: id, color: '#000', role, sortOrder })
  const chore = (p: Partial<DayChoreDto>): DayChoreDto => ({
    choreId: p.title ?? 'c', title: 'c', icon: null, starsValue: 0, coinsValue: 0, dollarsCents: 0, routine: null, completed: false,
    completedBy: null, mode: 'anyone', assignees: [], doneBy: [], times: 1, claims: [], untilDone: false, doneAt: null, timerMinutes: null, ...p
  })

  it('lists what each person still has, kids first, and the chores anyone can do', () => {
    const people = [person('mum', 'parent', 0), person('ava', 'child', 1), person('leo', 'child', 2)]
    const chores = [
      chore({ title: 'Bed', mode: 'each', assignees: ['ava', 'leo'], doneBy: ['leo'] }),
      chore({ title: 'Teeth', mode: 'each', assignees: ['ava'] }),
      chore({ title: 'Dishwasher' }),
      chore({ title: 'Vacuum', completed: true, completedBy: 'leo' }),
      chore({ title: 'Plants', mode: 'each', assignees: ['mum'] })
    ]
    const sets: DayChecklistDto[] = [
      { checklistId: 's', title: 'Screen time', items: [], people: [{ personId: 'ava', done: 1, total: 2, unlock: 'locked' }, { personId: 'leo', done: 2, total: 2, unlock: 'pending' }] },
      { checklistId: 'vg', title: 'Video Games', kind: 'videogames', items: [], people: [{ personId: 'leo', done: 0, total: 3, unlock: 'locked' }] }
    ]
    const due = choresDue(chores, sets, people)
    expect(due.people.map((d) => [d.person.id, d.chores, d.sets])).toEqual([
      ['ava', 2, ['Screen time 1/2']],
      ['leo', 0, ['Video Games 0/3']],
      ['mum', 1, []]
    ])
    expect(due.anyone).toEqual(['Dishwasher'])
  })
})

describe('evening summary and the corner button (v0.8.213)', () => {
  const sleep = { enabled: true, start: '20:30', end: '06:45' }
  it('shows for the 2 hours before the sleep screen, every evening, until tapped away', () => {
    expect(showEveningSummary(at(18, 29), sleep, null, '2026-12-01')).toBe(false)
    expect(showEveningSummary(at(18, 30), sleep, null, '2026-12-01')).toBe(true)
    expect(showEveningSummary(at(20, 29), sleep, null, '2026-12-01')).toBe(true)
    expect(showEveningSummary(at(20, 30), sleep, null, '2026-12-01')).toBe(false)
    expect(showEveningSummary(at(19), sleep, '2026-12-01', '2026-12-01')).toBe(false)
    // sleep off: 7 to 9 pm
    expect(showEveningSummary(at(19), { enabled: false, start: '20:30' }, null, '2026-12-01')).toBe(true)
    // sleep at 12:30 am: the window runs across midnight
    expect(showEveningSummary(at(23), { enabled: true, start: '00:30' }, null, '2026-12-01')).toBe(true)
    expect(showEveningSummary(at(0, 15), { enabled: true, start: '00:30' }, null, '2026-12-01')).toBe(true)
  })

  it('the button offers the summary of that time of day, even after it was tapped away', () => {
    expect(summaryWindow(at(7), sleep)).toBe('am')
    expect(summaryWindow(at(12), sleep)).toBeNull()
    expect(summaryWindow(at(19), sleep)).toBe('pm')
    expect(summaryWindow(at(21), sleep)).toBeNull()
  })
})
