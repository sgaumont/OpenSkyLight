import { HOME_MEMBER_ID, MAX_ROOM_PHONES, type CallPhone, type RoomInfo } from './calls'

/**
 * Group calls (v0.8.221), the parts that need no browser: who each phone is told is on the call,
 * who could still be added, and what each phone hears. The tablet's room (renderer
 * features/calls/room.ts) uses them.
 */

/** One phone on (or being rung for) the tablet's call. */
export interface RoomLeg {
  /** the phone's id */
  id: string
  name: string
  state: 'ringing' | 'on'
  /** the phone said it muted itself */
  muted: boolean
}

/** Phones that could be added: not on the call yet, while there's room for another. */
export function addablePhones(legs: RoomLeg[], phones: CallPhone[]): CallPhone[] {
  if (legs.length >= MAX_ROOM_PHONES) return []
  const on = new Set(legs.map((l) => l.id))
  return phones.filter((p) => !on.has(p.id)).map((p) => ({ id: p.id, name: p.name }))
}

/**
 * What one phone is told: everyone on the call but itself — Home first, then the other phones in
 * the order they were called — and who could still be added.
 */
export function roomInfoFor(
  recipientId: string,
  legs: RoomLeg[],
  home: { muted: boolean },
  talking: ReadonlySet<string>,
  phones: CallPhone[]
): RoomInfo {
  return {
    members: [
      { id: HOME_MEMBER_ID, name: 'Home', state: 'on', muted: home.muted, talking: talking.has(HOME_MEMBER_ID) },
      ...legs
        .filter((l) => l.id !== recipientId)
        .map((l) => ({ id: l.id, name: l.name, state: l.state, muted: l.muted, talking: l.state === 'on' && talking.has(l.id) }))
    ],
    addable: addablePhones(legs, phones)
  }
}

/**
 * What each connected phone hears (mix-minus): the tablet's microphone and every other connected
 * phone, never itself. Phone ids → the member ids mixed into what it is sent.
 */
export function mixPlan(connected: string[]): Record<string, string[]> {
  const plan: Record<string, string[]> = {}
  for (const id of connected) plan[id] = [HOME_MEMBER_ID, ...connected.filter((other) => other !== id)]
  return plan
}

/** "Dad", "Dad and Mom", "Dad, Mom and Grandma" */
export function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

const str = (x: unknown, max: number): string | null => (typeof x === 'string' && x.length > 0 ? x.slice(0, max) : null)

/**
 * The room info a phone got over the call's data channel, checked (it came from the tablet, but a
 * phone shows it as text only, and a malformed one is dropped). Null when it isn't one.
 */
export function asRoomInfo(x: unknown): RoomInfo | null {
  if (!x || typeof x !== 'object') return null
  const o = x as { members?: unknown; addable?: unknown }
  if (!Array.isArray(o.members) || !Array.isArray(o.addable)) return null
  const members: RoomInfo['members'] = []
  for (const m of o.members.slice(0, MAX_ROOM_PHONES + 1)) {
    const r = m as Record<string, unknown>
    const id = str(r?.id, 64)
    const name = str(r?.name, 60)
    if (!id || !name) continue
    members.push({ id, name, state: r.state === 'ringing' ? 'ringing' : 'on', muted: r.muted === true, talking: r.talking === true })
  }
  const addable: CallPhone[] = []
  for (const p of o.addable.slice(0, 20)) {
    const r = p as Record<string, unknown>
    const id = str(r?.id, 64)
    const name = str(r?.name, 60)
    if (id && name) addable.push({ id, name })
  }
  return { members, addable }
}
