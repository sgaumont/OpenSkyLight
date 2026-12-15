import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { chatPhotoUrl } from '../api/chatPhotos'
import { useBackHandler } from '../lib/backButton'
import { photoRatio } from '@shared/chatPhoto'

function usePhoto(name: string, size: 'thumb' | 'full'): { src: string | null; failed: boolean } {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let url: string | null = null
    let live = true
    setSrc(null)
    setFailed(false)
    chatPhotoUrl(name, size)
      .then((u) => {
        url = u
        if (live) setSrc(u)
        else URL.revokeObjectURL(u)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [name, size])
  return { src, failed }
}

/** A picture in the conversation; tapping it fills the screen. Its space is kept while it loads. */
export function ChatPhoto({ name, ratio }: { name: string; ratio: number | null }) {
  const { src, failed } = usePhoto(name, 'thumb')
  const [open, setOpen] = useState(false)
  const r = photoRatio(ratio)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!src}
        aria-label="Open picture"
        className="block max-w-full overflow-hidden rounded-2xl bg-paper-deep shadow-card"
        style={{ aspectRatio: r, width: `min(15rem, ${18 * r}rem)` }}
        data-chat-photo
      >
        {src && <img src={src} alt="Picture" className="h-full w-full object-cover" />}
        {failed && <span className="p-3 text-sm font-bold text-ink-faint">Picture not available</span>}
      </button>
      {open && src && <PhotoViewer name={name} preview={src} onClose={() => setOpen(false)} />}
    </>
  )
}

function PhotoViewer({ name, preview, onClose }: { name: string; preview: string; onClose: () => void }) {
  useBackHandler(true, onClose)
  const { src } = usePhoto(name, 'full')
  return createPortal(
    <button
      type="button"
      onClick={onClose}
      aria-label="Close picture"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black"
      data-chat-photo-viewer
    >
      {/* the small copy shows at once, until the full one is here */}
      <img src={src ?? preview} alt="Picture" className="h-full w-full object-contain" />
    </button>,
    document.body
  )
}
