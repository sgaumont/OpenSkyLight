import { useEffect, useRef } from 'react'

/**
 * A live camera picture (video calls, v0.8.216); the tablet uses it too. Always muted and
 * given the video track only: the call's sound plays through its own audio element.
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
  // v0.8.219: the picture only, never the stream's sound. A <video> given a stream with audio
  // tracks starts its own (muted) sound outputs; on Android those made the WebView play the whole
  // call as media instead of voice, and the phone's echo canceller ignores media → echo + crackle.
  // Keyed on the track: flipping the camera swaps it inside the same stream.
  const track = stream.getVideoTracks()[0] ?? null
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = track ? new MediaStream([track]) : null
    if (track) void el.play().catch(() => {})
  }, [track])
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
