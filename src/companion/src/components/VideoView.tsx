import { useEffect, useRef } from 'react'

/**
 * A live camera picture (video calls, v0.8.216); the tablet uses it too. Always muted: the call's
 * sound plays through its own audio element, whether or not a picture is on screen.
 * `mirror`: our own front camera, shown like a mirror (the other side sees it the right way round).
 */
export function VideoView({
  stream,
  mirror = false,
  className = '',
  label
}: {
  stream: MediaStream
  mirror?: boolean
  className?: string
  label: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => {})
  }, [stream])
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-label={label}
      className={`bg-black object-cover ${className}`}
      style={mirror ? { transform: 'scaleX(-1)' } : undefined}
    />
  )
}
