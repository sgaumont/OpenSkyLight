import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import { summaryWindow } from '@shared/morningSummary'
import { useSettings } from '../../api/hooks'
import { MoonIcon, SunIcon } from '../../components/icons'
import { ZONE } from '../../stores/uiStore'
import { showSummaryNow } from './KioskOverlays'

/**
 * Bottom-left (v0.8.213): a ☀️ while the morning summary is due (wake-up time to 9:00), a 🌙 while the
 * evening one is (the 2 hours before the sleep screen). A tap brings that summary back up, even after
 * it was tapped away. Hidden the rest of the day.
 */
export function SummaryButton() {
  const { data: settings } = useSettings()
  const [now, setNow] = useState(() => DateTime.now().setZone(ZONE))
  useEffect(() => {
    const t = setInterval(() => setNow(DateTime.now().setZone(ZONE)), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!settings) return null
  const kind = summaryWindow(now.hour * 60 + now.minute, settings.sleep)
  if (!kind) return null
  const Icon = kind === 'am' ? SunIcon : MoonIcon
  return (
    <button
      type="button"
      onClick={() => showSummaryNow(kind)}
      aria-label={kind === 'am' ? 'Show the morning summary' : 'Show the evening summary'}
      className="pressable fixed bottom-3 left-3 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-ember text-white shadow-float ring-4 ring-paper"
      data-summary-button={kind}
    >
      <Icon size={30} />
    </button>
  )
}
