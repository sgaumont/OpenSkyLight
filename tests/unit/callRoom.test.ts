import { describe, expect, it } from 'vitest'
import { addablePhones, asRoomInfo, mixPlan, namesList, roomInfoFor, type RoomLeg } from '../../src/shared/callRoom'
import { HOME_MEMBER_ID, MAX_ROOM_PHONES } from '../../src/shared/calls'

const dad: RoomLeg = { id: 'phone-dad-0001', name: 'Dad', state: 'on', muted: false }
const mom: RoomLeg = { id: 'phone-mom-0002', name: 'Mom', state: 'on', muted: true }
const gma: RoomLeg = { id: 'phone-gma-0003', name: 'Grandma', state: 'ringing', muted: false }
const phones = [dad, mom, gma, { id: 'phone-gpa-0004', name: 'Grandpa' }, { id: 'phone-kat-0005', name: 'Aunt Kate' }]

describe('group calls: the room (v0.8.221)', () => {
  it('each phone hears the tablet and every other connected phone, never itself', () => {
    expect(mixPlan([dad.id, mom.id, 'phone-x'])).toEqual({
      [dad.id]: [HOME_MEMBER_ID, mom.id, 'phone-x'],
      [mom.id]: [HOME_MEMBER_ID, dad.id, 'phone-x'],
      'phone-x': [HOME_MEMBER_ID, dad.id, mom.id]
    })
    expect(mixPlan([dad.id])).toEqual({ [dad.id]: [HOME_MEMBER_ID] })
  })

  it('a phone is told everyone else (Home first), with ringing / muted / talking, and who could be added', () => {
    const info = roomInfoFor(dad.id, [dad, mom, gma], { muted: false }, new Set([HOME_MEMBER_ID, mom.id, gma.id]), phones)
    expect(info.members).toEqual([
      { id: HOME_MEMBER_ID, name: 'Home', state: 'on', muted: false, talking: true },
      { id: mom.id, name: 'Mom', state: 'on', muted: true, talking: true },
      // still ringing: never "talking"
      { id: gma.id, name: 'Grandma', state: 'ringing', muted: false, talking: false }
    ])
    expect(info.addable.map((p) => p.name)).toEqual(['Grandpa', 'Aunt Kate'])
  })

  it(`no one can be added once ${MAX_ROOM_PHONES} phones are on (or being rung for) the call`, () => {
    const four = [dad, mom, gma, { id: 'phone-gpa-0004', name: 'Grandpa', state: 'on' as const, muted: false }]
    expect(addablePhones(four, phones)).toEqual([])
    expect(addablePhones([dad], phones).map((p) => p.name)).toEqual(['Mom', 'Grandma', 'Grandpa', 'Aunt Kate'])
  })

  it('a malformed room message is dropped; names and lists are clipped', () => {
    expect(asRoomInfo(null)).toBeNull()
    expect(asRoomInfo({ members: 'x', addable: [] })).toBeNull()
    const info = asRoomInfo({
      members: [{ id: 'home', name: 'Home', state: 'on', talking: true }, { id: 5, name: 'bad' }, { id: 'p1', name: 'x'.repeat(200), state: 'weird', muted: 'yes' }],
      addable: [{ id: 'p2', name: 'Kate' }, { name: 'no id' }]
    })
    expect(info?.members).toEqual([
      { id: 'home', name: 'Home', state: 'on', muted: false, talking: true },
      { id: 'p1', name: 'x'.repeat(60), state: 'on', muted: false, talking: false }
    ])
    expect(info?.addable).toEqual([{ id: 'p2', name: 'Kate' }])
  })

  it('names read like a sentence', () => {
    expect(namesList([])).toBe('')
    expect(namesList(['Dad'])).toBe('Dad')
    expect(namesList(['Dad', 'Mom'])).toBe('Dad and Mom')
    expect(namesList(['Dad', 'Mom', 'Grandma'])).toBe('Dad, Mom and Grandma')
  })
})
