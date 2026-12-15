import { useState } from 'react'
import { createPortal } from 'react-dom'
import { photoRatio } from '@shared/chatPhoto'

/**
 * A phone's picture in the conversation (big = the one new picture in the pop-up); tapping it fills the
 * screen, tapping again closes it. Served by osl-photo://chat/ from userData/chat-photos.
 */
export function ChatPhoto({ name, ratio, big = false, inPopup = false }: { name: string; ratio: number | null; big?: boolean; inPopup?: boolean }) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const r = photoRatio(ratio)
  const src = `osl-photo://chat/${encodeURIComponent(name)}`
  if (failed) return <div className="rounded-2xl bg-paper-deep px-5 py-2.5 text-xl font-bold text-ink-faint">Picture not available</div>
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open picture"
        className="pressable block max-w-full overflow-hidden rounded-2xl bg-paper-deep shadow-card"
        style={{ aspectRatio: r, width: big ? `min(36rem, ${27 * r}rem)` : `min(24rem, ${18 * r}rem)` }}
        data-chat-photo
      >
        <img src={src} alt="Picture" draggable={false} onError={() => setFailed(true)} className="h-full w-full object-cover" />
      </button>
      {open &&
        createPortal(
          <button
            type="button"
            // taps here belong to the picture, not the screensaver or pop-up underneath
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setOpen(false)}
            aria-label="Close picture"
            // over the pop-up when opened from it; from the Chat screen, under the screensaver
            className={`fixed inset-0 flex items-center justify-center bg-black ${inPopup ? 'z-[87]' : 'z-[70]'}`}
            data-chat-photo-viewer
          >
            <img src={src} alt="Picture" draggable={false} className="h-full w-full object-contain" />
          </button>,
          document.body
        )}
    </>
  )
}
