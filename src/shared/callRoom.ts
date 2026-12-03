import { HOME_MEMBER_ID, homeNameFor, isCallsOnly, MAX_ROOM_PHONES, type CallPhone, type RoomInfo } from './calls'

/**
 * Group calls (v0.8.221), the parts that need no browser: who each phone is told is on the call,
 * who could still be added, and what each phone hears — and (v0.8.223, group video) who each
 * phone sees and where. The tablet's room (renderer features/calls/room.ts) uses them.
 */

/** One phone on (or being rung for) the tablet's call. */
export interface RoomLeg {
  /** the phone's id */
  id: string
  name: string
  state: 'ringing' | 'on'
  /** the phone said it muted itself */
  muted: boolean
  /** v0.8.224: a calls-only phone (the grandparents'): sees the tablet as "Family", can't add anyone */
  callsOnly?: boolean
}

/** Phones that could be added: not on the call yet, while there's room for another. */
export function addablePhones(legs: RoomLeg[], phones: CallPhone[]): CallPhone[] {
  if (legs.length >= MAX_ROOM_PHONES) return []
  const on = new Set(legs.map((l) => l.id))
  return phones.filter((p) => !on.has(p.id)).map((p) => ({ id: p.id, name: p.name }))
}

/**
 * What one phone is told: everyone on the call but itself — Home first, then the other phones in
 * the order they were called — and who could still be added. A calls-only phone (v0.8.224) is told
 * the tablet is "Family" and that no one can be added (it may only call the tablet).
 */
export function roomInfoFor(
  recipientId: string,
  legs: RoomLeg[],
  home: { muted: boolean },
  talking: ReadonlySet<string>,
  phones: CallPhone[]
): RoomInfo {
  const recipient = legs.find((l) => l.id === recipientId) ?? { id: recipientId }
  return {
    members: [
      { id: HOME_MEMBER_ID, name: homeNameFor(recipient), state: 'on', muted: home.muted, talking: talking.has(HOME_MEMBER_ID) },
      ...legs
        .filter((l) => l.id !== recipientId)
        .map((l) => ({ id: l.id, name: l.name, state: l.state, muted: l.muted, talking: l.state === 'on' && talking.has(l.id) }))
    ],
    addable: isCallsOnly(recipient) ? [] : addablePhones(legs, phones)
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

/** One face in a group video picture (v0.8.223): a member, and whether their camera is on. */
export interface VideoTile {
  id: string
  name: string
  state: 'ringing' | 'on'
  muted: boolean
  talking: boolean
  /** their camera is on (a ringing phone: false) */
  camera: boolean
}

/**
 * Group video (v0.8.223): what one phone's picture shows — the same people its room info lists
 * (Home first, then the other phones, never itself), each with their camera on or off.
 */
export function videoTilesFor(
  recipientId: string,
  legs: RoomLeg[],
  home: { muted: boolean; camera: boolean },
  talking: ReadonlySet<string>,
  cameras: ReadonlyMap<string, boolean>
): VideoTile[] {
  return roomInfoFor(recipientId, legs, home, talking, []).members.map((m) => ({
    ...m,
    camera: m.id === HOME_MEMBER_ID ? home.camera : m.state === 'on' && cameras.get(m.id) === true
  }))
}

export interface TileRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Where each face goes in a phone's group video picture (v0.8.223, the user's mockup): Home
 * (tiles[0]) big across the top, the others below in two columns (one alone: full width; an odd
 * last one: centred). `w`×`h` is the whole picture, `gap` the space between faces.
 */
export function compositeLayout(count: number, w: number, h: number, gap: number): TileRect[] {
  if (count <= 0) return []
  if (count === 1) return [{ x: 0, y: 0, w, h }]
  const others = count - 1
  // v0.8.225 (up to 6 phones): with 4–5 others (2–3 rows below) Home gives up some height
  const homeH = Math.round((h - gap) * (others > 3 ? 0.44 : 0.58))
  const rects: TileRect[] = [{ x: 0, y: 0, w, h: homeH }]
  const cols = others === 1 ? 1 : 2
  const rows = Math.ceil(others / cols)
  const top = homeH + gap
  const tileW = Math.floor((w - gap * (cols - 1)) / cols)
  const tileH = Math.floor((h - top - gap * (rows - 1)) / rows)
  for (let i = 0; i < others; i++) {
    const row = Math.floor(i / cols)
    const col = i % cols
    const lastAlone = cols === 2 && others % 2 === 1 && i === others - 1
    rects.push({ x: lastAlone ? Math.round((w - tileW) / 2) : col * (tileW + gap), y: top + row * (tileH + gap), w: tileW, h: tileH })
  }
  return rects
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
