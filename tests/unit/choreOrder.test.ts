import { describe, expect, it } from 'vitest'
import { sortDayChores } from '../../src/shared/choreOrder'

describe('sortDayChores', () => {
  it('lists chores A-Z by name, whoever they are for', () => {
    const chores = [
      { mode: 'anyone' as const, title: 'Read' },
      { mode: 'each' as const, title: 'Outside' },
      { mode: 'anyone' as const, title: 'empty dishwasher' },
      { mode: 'each' as const, title: 'Creative' }
    ]
    expect(sortDayChores(chores).map((c) => c.title)).toEqual(['Creative', 'empty dishwasher', 'Outside', 'Read'])
    expect(chores[0].title).toBe('Read') // the input is left as it was
  })

  it('numbers sort like people expect', () => {
    expect(sortDayChores([{ title: 'Laundry 10' }, { title: 'Laundry 2' }]).map((c) => c.title)).toEqual(['Laundry 2', 'Laundry 10'])
  })
})
