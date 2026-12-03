import { describe, expect, it } from 'vitest'
import { addablePhones, asRoomInfo, compositeLayout, mixPlan, namesList, roomInfoFor, videoTilesFor, type RoomLeg, type TileRect } from '../../src/shared/callRoom'
import { callsOnlyPhoneId, HOME_MEMBER_ID, homeNameFor, isCallsOnly, MAX_ROOM_PHONES } from '../../src/shared/calls'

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
    const full: RoomLeg[] = Array.from({ length: MAX_ROOM_PHONES }, (_, i) => ({ id: `phone-full-${i}`, name: `P${i}`, state: 'on', muted: false }))
    expect(addablePhones(full, phones)).toEqual([])
    expect(addablePhones(full.slice(1), phones).length).toBeGreaterThan(0)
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

  it('a calls-only phone (the grandparents, v0.8.224) sees the tablet as "Family" and can add no one', () => {
    const nana: RoomLeg = { id: callsOnlyPhoneId('0123456789abcdef'), name: 'Nana', state: 'on', muted: false }
    const book = [...phones, { id: nana.id, name: 'Nana', callsOnly: true }]
    // by its id alone (the room may only know { id, name })
    const hers = roomInfoFor(nana.id, [dad, nana], { muted: false }, new Set(), book)
    expect(hers.members.map((m) => m.name)).toEqual(['Family', 'Dad'])
    expect(hers.addable).toEqual([])
    // the family still sees "Home", and may add her
    const his = roomInfoFor(dad.id, [dad, nana], { muted: false }, new Set(), book)
    expect(his.members.map((m) => m.name)).toEqual(['Home', 'Nana'])
    expect(his.addable.map((p) => p.name)).toContain('Mom')
    // her group video picture names the tablet "Family" too
    expect(videoTilesFor(nana.id, [dad, nana], { muted: false, camera: true }, new Set(), new Map())[0].name).toBe('Family')
    expect(isCallsOnly({ id: nana.id })).toBe(true)
    expect(isCallsOnly({ id: 'phone-dad-0001' })).toBe(false)
    expect(isCallsOnly({ id: 'x', callsOnly: true })).toBe(true)
    expect(homeNameFor(null)).toBe('Home')
  })

  it('names read like a sentence', () => {
    expect(namesList([])).toBe('')
    expect(namesList(['Dad'])).toBe('Dad')
    expect(namesList(['Dad', 'Mom'])).toBe('Dad and Mom')
    expect(namesList(['Dad', 'Mom', 'Grandma'])).toBe('Dad, Mom and Grandma')
  })

  it('group video: each phone sees Home first and the others, never itself, with cameras on or off (v0.8.223)', () => {
    const cameras = new Map([
      [dad.id, true],
      [mom.id, false],
      // a ringing phone has no picture yet, whatever it last said
      [gma.id, true]
    ])
    const tiles = videoTilesFor(dad.id, [dad, mom, gma], { muted: true, camera: true }, new Set([mom.id]), cameras)
    expect(tiles).toEqual([
      { id: HOME_MEMBER_ID, name: 'Home', state: 'on', muted: true, talking: false, camera: true },
      { id: mom.id, name: 'Mom', state: 'on', muted: true, talking: true, camera: false },
      { id: gma.id, name: 'Grandma', state: 'ringing', muted: false, talking: false, camera: false }
    ])
    expect(videoTilesFor(mom.id, [dad, mom], { muted: false, camera: false }, new Set(), cameras).map((t) => [t.name, t.camera])).toEqual([
      ['Home', false],
      ['Dad', true]
    ])
  })

  it('group video layout: Home big on top, the others below in two columns, all inside the picture', () => {
    const inside = (r: TileRect): boolean => r.x >= 0 && r.y >= 0 && r.x + r.w <= 544 && r.y + r.h <= 992
    expect(compositeLayout(0, 544, 992, 12)).toEqual([])
    expect(compositeLayout(1, 544, 992, 12)).toEqual([{ x: 0, y: 0, w: 544, h: 992 }])
    // Home + one phone: two full-width rows, Home the taller
    const two = compositeLayout(2, 544, 992, 12)
    expect(two[0]).toMatchObject({ x: 0, y: 0, w: 544 })
    expect(two[1]).toMatchObject({ x: 0, w: 544, y: two[0].h + 12 })
    expect(two[0].h).toBeGreaterThan(two[1].h)
    // Home + two: side by side below
    const three = compositeLayout(3, 544, 992, 12)
    expect(three[1].y).toBe(three[2].y)
    expect(three[2].x).toBe(three[1].w + 12)
    // Home + three (four phones on the call): 2 + 1, the last one centred
    const four = compositeLayout(4, 544, 992, 12)
    expect(four[3].y).toBeGreaterThan(four[1].y)
    expect(four[3].x + four[3].w / 2).toBeCloseTo(272, 0)
    for (const rects of [two, three, four]) {
      expect(rects.every(inside)).toBe(true)
      // no two faces overlap
      for (const [i, a] of rects.entries())
        for (const b of rects.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    }
  })
})
