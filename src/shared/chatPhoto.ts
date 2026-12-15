/**
 * The shape a chat picture is shown in (width ÷ height): its own, but never so tall or wide that it
 * takes over the conversation. Unknown = square. Tapping it shows the whole picture.
 */
export function photoRatio(ratio: number | null): number {
  return ratio && Number.isFinite(ratio) ? Math.min(2, Math.max(0.6, ratio)) : 1
}

/** Chat text for places that only have words (notifications): "📷 Photo", "📷 Look at this!". */
export function photoText(m: { text: string; photo?: string | null }): string {
  return m.photo ? `📷 ${m.text || 'Photo'}` : m.text
}
