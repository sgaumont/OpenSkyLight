import { useState } from 'react'
import { useSpotifyMutations, useSpotifyStatus } from '../../api/hooks'
import { BigButton, FieldLabel, Toggle } from '../../components/ui'
import { OskInput } from '../../components/Osk'

/**
 * Settings → General → 🎵 Spotify (v0.8.226): the screensaver's "Now playing" card. One account.
 * Setup: make an app at developer.spotify.com with the redirect URI shown here, paste its Client ID,
 * Connect (signs in in the browser), and the song playing shows above Meals today.
 */
export function SpotifySection() {
  const { data: status } = useSpotifyStatus()
  const m = useSpotifyMutations()
  const [clientId, setClientId] = useState('')
  const [copied, setCopied] = useState(false)
  if (!status) return null

  const copyUri = (): void => {
    void navigator.clipboard.writeText(status.redirectUri).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  const validId = /^[0-9a-zA-Z]{16,64}$/.test(clientId.trim())

  return (
    <div data-spotify-section>
      <FieldLabel>🎵 Spotify — Now playing</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-semibold text-ink-soft">
            Show the song playing on Spotify on the screensaver, above Meals today (music only, hidden while paused)
          </span>
          <Toggle checked={status.show} onChange={(show) => m.setShow.mutate({ show })} label="Show Spotify on the screensaver" />
        </div>
        {status.show && (
          <div className="flex items-center gap-3" data-spotify-lyrics-row>
            <span className="flex-1 text-base font-semibold text-ink-soft">
              Show lyrics on the card, the line being sung (from LRCLIB; only the song, artist and length are sent)
            </span>
            <Toggle checked={status.lyrics} onChange={(on) => m.setLyrics.mutate({ on })} label="Show lyrics" />
          </div>
        )}

        {!status.clientId ? (
          <>
            <p className="text-sm font-semibold text-ink-soft">
              1. At developer.spotify.com → Dashboard → Create app, add this Redirect URI and tick “Web API”:
            </p>
            <div className="flex items-center gap-3">
              <code className="flex-1 truncate rounded-lg bg-card px-3 py-2 text-base font-bold text-ink" data-spotify-redirect>
                {status.redirectUri}
              </code>
              <BigButton variant="ghost" onClick={copyUri}>
                {copied ? 'Copied ✓' : 'Copy'}
              </BigButton>
            </div>
            <p className="text-sm font-semibold text-ink-soft">2. Paste the app’s Client ID here:</p>
            <div className="flex gap-2">
              <div className="flex-1">
                <OskInput value={clientId} onChange={setClientId} placeholder="Client ID (32 letters and numbers)" />
              </div>
              <BigButton
                disabled={!validId}
                onClick={() => {
                  m.setClientId.mutate({ clientId: clientId.trim() })
                  setClientId('')
                }}
              >
                Save
              </BigButton>
            </div>
          </>
        ) : status.connected ? (
          <div className="flex items-center gap-3">
            <span className="flex-1 text-base font-bold text-ink" data-spotify-connected>
              ✓ Connected as {status.account ?? 'your Spotify account'}
            </span>
            <BigButton variant="ghost" onClick={() => m.disconnect.mutate()}>
              Disconnect
            </BigButton>
          </div>
        ) : (
          <>
            <p className="text-base font-semibold text-ink-soft">
              Client ID saved. Connect opens the browser to sign in to Spotify (the account must be added under the
              app’s “User Management”).
            </p>
            <div className="flex items-center justify-end gap-3">
              <BigButton variant="ghost" onClick={() => m.setClientId.mutate({ clientId: null })}>
                Change app
              </BigButton>
              <BigButton disabled={m.connect.isPending} onClick={() => m.connect.mutate()}>
                {m.connect.isPending ? 'Waiting for Spotify…' : 'Connect'}
              </BigButton>
            </div>
          </>
        )}

        {status.connected && !status.canControl && (
          // v0.8.227: sign-ins from 0.8.226 lack the scope for the card's Pause / Next
          <div className="flex items-center gap-3" data-spotify-reconnect>
            <span className="flex-1 text-base font-semibold text-ink-soft">
              Reconnect to add Pause and Next buttons to the screensaver card (they need Spotify Premium).
            </span>
            <BigButton disabled={m.connect.isPending} onClick={() => m.connect.mutate()}>
              {m.connect.isPending ? 'Waiting for Spotify…' : 'Reconnect'}
            </BigButton>
          </div>
        )}
        {status.connected && (
          <p className="text-sm font-semibold text-ink-faint">
            App {status.clientId?.slice(0, 6)}… ·{' '}
            <button type="button" className="underline" onClick={() => m.setClientId.mutate({ clientId: null })}>
              use a different app
            </button>
          </p>
        )}
        {status.connected && status.recentChanges.length > 0 && (
          // v0.8.235: how quickly a new song (and its lyrics) reached the screensaver, newest first
          <p className="text-sm font-semibold text-ink-faint" data-spotify-timings>
            Last song changes, shown at:{' '}
            {status.recentChanges
              .map((c) => `${secs(c.cardMs)}${status.lyrics ? ` (lyrics ${c.lyricsMs === null ? '–' : secs(c.lyricsMs)})` : ''}`)
              .join(' · ')}{' '}
            into the song
          </p>
        )}
        {status.lastError && <p className="text-sm font-bold text-ember-deep">⚠ {status.lastError}</p>}
      </div>
    </div>
  )
}

/** 1234 → "1.2 s" */
function secs(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`
}
