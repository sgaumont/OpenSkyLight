import { HOME_MEMBER_ID } from '@shared/calls'
import { compositeLayout, type TileRect, type VideoTile } from '@shared/callRoom'

/**
 * Group video (v0.8.223): the picture each phone is sent. Every phone keeps its one connection to
 * the tablet, so the tablet DRAWS each phone a picture of everyone else (Home big on top, the other
 * phones below — the user's mockup) on a canvas and sends that instead of its camera
 * (CallPeer.sendVideo = replaceTrack, no renegotiation; the phones need nothing new). The video
 * counterpart of the mix-minus sound in room.ts: a phone never sees itself (its own camera shows
 * in its corner, on the phone). Names, Muted, the green talking ring, "Camera off" and "Ringing…"
 * are drawn in. One canvas per phone, FPS frames a second.
 */

/** the picture's size: portrait, about the shape of the middle of a phone's call screen */
export const COMPOSITE_W = 544
export const COMPOSITE_H = 992
const FPS = 15
const GAP = 12
const RADIUS = 20
const BG = '#0f0d0a'
const TILE_BG = '#262019'
const RINGING_BG = '#1c1813'
const TALKING = '#4cc38a'
const MUTED = '#ff8a7a'
const FONT = '"Nunito Variable", ui-sans-serif, system-ui, sans-serif'
/** circle colours for a face with its camera off (Home's is the app's ember) */
const MEMBER_COLORS = ['#3f8f6a', '#b86b9c', '#4d6fa8', '#b8742c', '#7a5bb0']
const HOME_COLOR = '#d95b3a'

const MIC = new Path2D('M5 11a7 7 0 0 0 14 0M12 18v3')
const MIC_OFF = new Path2D('M4 4l16 16')

export interface CompositeScene {
  /** member id (HOME_MEMBER_ID or a phone id) → the video track of their camera */
  pictures: Map<string, MediaStreamTrack>
  /** each phone that is sent a picture, and who it shows (videoTilesFor) */
  recipients: { id: string; tiles: VideoTile[] }[]
}

function colorFor(id: string): string {
  if (id === HOME_MEMBER_ID) return HOME_COLOR
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return MEMBER_COLORS[h % MEMBER_COLORS.length]
}

/** the video into the rect, cropped to fill it; portrait pictures keep the top (faces) */
function drawCover(g: CanvasRenderingContext2D, el: HTMLVideoElement, r: TileRect): void {
  const vw = el.videoWidth
  const vh = el.videoHeight
  const want = r.w / r.h
  let sx = 0
  let sy = 0
  let sw = vw
  let sh = vh
  if (vw / vh > want) {
    sw = vh * want
    sx = (vw - sw) / 2
  } else {
    sh = vw / want
    sy = (vh - sh) * (vh > vw ? 0.3 : 0.5)
  }
  g.drawImage(el, sx, sy, sw, sh, r.x, r.y, r.w, r.h)
}

function paintTile(g: CanvasRenderingContext2D, t: VideoTile, r: TileRect, el: HTMLVideoElement | undefined): void {
  const ringing = t.state === 'ringing'
  const big = r.w > COMPOSITE_W * 0.7 && r.h > COMPOSITE_H * 0.4
  g.save()
  g.beginPath()
  g.roundRect(r.x, r.y, r.w, r.h, RADIUS)
  g.clip()
  g.fillStyle = ringing ? RINGING_BG : TILE_BG
  g.fillRect(r.x, r.y, r.w, r.h)
  const live = !ringing && t.camera && !!el && el.readyState >= 2 && el.videoWidth > 0
  if (live) {
    drawCover(g, el, r)
  } else {
    // a circle with their initial, and why there's no picture
    const d = Math.min(r.w, r.h) * (big ? 0.3 : 0.36)
    const cx = r.x + r.w / 2
    const cy = r.y + r.h / 2 - d * 0.25
    g.globalAlpha = ringing ? 0.7 : 1
    g.fillStyle = colorFor(t.id)
    g.beginPath()
    g.arc(cx, cy, d / 2, 0, Math.PI * 2)
    g.fill()
    g.globalAlpha = 1
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `800 ${Math.round(d * 0.46)}px ${FONT}`
    g.fillText(t.name.trim().charAt(0).toUpperCase() || '?', cx, cy + d * 0.03)
    g.font = `${ringing ? 800 : 700} ${big ? 26 : 19}px ${FONT}`
    g.fillStyle = ringing ? '#ffffff' : '#cfc6b6'
    g.fillText(ringing ? `Ringing ${t.name}…` : 'Camera off', cx, cy + d / 2 + (big ? 30 : 22), r.w - 16)
  }
  g.restore()

  if (ringing) {
    g.save()
    g.setLineDash([10, 8])
    g.lineWidth = 3
    g.strokeStyle = '#5a5045'
    g.beginPath()
    g.roundRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, RADIUS)
    g.stroke()
    g.restore()
    return
  }
  if (t.talking) {
    g.lineWidth = 6
    g.strokeStyle = TALKING
    g.beginPath()
    g.roundRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6, RADIUS - 3)
    g.stroke()
  }

  // the name, bottom left, in a dark pill (a red crossed-out microphone first when muted)
  const size = big ? 26 : 20
  g.font = `800 ${size}px ${FONT}`
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  const icon = t.muted ? size * 0.95 : 0
  const padX = size * 0.55
  const textW = Math.min(g.measureText(t.name).width, r.w - 24 - padX * 2 - icon)
  const pillH = size * 1.55
  const px = r.x + 12
  const py = r.y + r.h - 12 - pillH
  g.fillStyle = 'rgba(0,0,0,0.55)'
  g.beginPath()
  g.roundRect(px, py, padX * 2 + icon + textW, pillH, pillH / 2)
  g.fill()
  if (t.muted) {
    g.save()
    const s = icon / 24
    g.translate(px + padX * 0.8, py + (pillH - icon) / 2)
    g.scale(s, s)
    g.strokeStyle = MUTED
    g.lineWidth = 2.4
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.beginPath()
    g.roundRect(9, 3, 6, 11, 3)
    g.stroke()
    g.stroke(MIC)
    g.stroke(MIC_OFF)
    g.restore()
  }
  g.fillStyle = '#ffffff'
  g.fillText(t.name, px + padX + icon, py + pillH / 2 + 1, textW)
}

function paint(g: CanvasRenderingContext2D, tiles: VideoTile[], sources: Map<string, { el: HTMLVideoElement }>): void {
  g.fillStyle = BG
  g.fillRect(0, 0, COMPOSITE_W, COMPOSITE_H)
  const rects = compositeLayout(tiles.length, COMPOSITE_W, COMPOSITE_H, GAP)
  tiles.forEach((t, i) => paintTile(g, t, rects[i], sources.get(t.id)?.el))
}

/**
 * Draws every phone's picture from `scene()` (read each frame, so muted / talking / camera changes
 * show at once). `trackFor(phoneId)` is the picture to send that phone.
 */
export function createCompositor(scene: () => CompositeScene) {
  // the cameras play in <video> elements (drawImage needs one), kept in the page but invisible
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.dataset.callCompositor = ''
  Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: '2px', height: '2px', overflow: 'hidden', opacity: '0', pointerEvents: 'none' })
  document.body.appendChild(host)
  const sources = new Map<string, { track: MediaStreamTrack; el: HTMLVideoElement }>()
  const outputs = new Map<string, { g: CanvasRenderingContext2D; track: MediaStreamTrack }>()

  function sync(s: CompositeScene): void {
    for (const [id, src] of sources) {
      if (s.pictures.get(id) === src.track) continue
      src.el.srcObject = null
      src.el.remove()
      sources.delete(id)
    }
    for (const [id, track] of s.pictures) {
      if (sources.has(id)) continue
      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      el.autoplay = true
      // the picture only: a <video> never gets a call's sound (v0.8.219)
      el.srcObject = new MediaStream([track])
      host.appendChild(el)
      void el.play().catch(() => undefined)
      sources.set(id, { track, el })
    }
    for (const [id, o] of outputs) {
      if (s.recipients.some((r) => r.id === id)) continue
      o.track.stop()
      outputs.delete(id)
    }
    for (const r of s.recipients) {
      if (outputs.has(r.id)) continue
      const canvas = document.createElement('canvas')
      canvas.width = COMPOSITE_W
      canvas.height = COMPOSITE_H
      const g = canvas.getContext('2d')
      if (!g) continue
      const track = canvas.captureStream(FPS).getVideoTracks()[0]
      if (!track) continue
      // names and faces stay sharp: lower the frame rate before the resolution
      track.contentHint = 'detail'
      outputs.set(r.id, { g, track })
    }
  }

  let closed = false
  function frame(): void {
    if (closed) return
    const s = scene()
    sync(s)
    for (const r of s.recipients) {
      const o = outputs.get(r.id)
      if (o) paint(o.g, r.tiles, sources)
    }
  }
  const timer = setInterval(frame, Math.round(1000 / FPS))

  return {
    /** catch up with the scene now (before handing out pictures) */
    refresh: frame,
    /** the picture for this phone (null: it isn't one of the scene's recipients) */
    trackFor(phoneId: string): MediaStreamTrack | null {
      return outputs.get(phoneId)?.track ?? null
    },
    close(): void {
      closed = true
      clearInterval(timer)
      for (const o of outputs.values()) o.track.stop()
      outputs.clear()
      for (const s of sources.values()) s.el.srcObject = null
      sources.clear()
      host.remove()
    }
  }
}
export type Compositor = ReturnType<typeof createCompositor>
