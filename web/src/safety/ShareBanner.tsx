import { useState } from 'react'
import { errorMessages } from '../api'
import { ErrorList } from '../components'
import { formatTime } from '../dates'
import LiveShareSheet from './LiveShareSheet'
import type { StoredShare } from './liveShares'
import { LINK_LABEL, useLiveShares } from './LiveSharesProvider'

/** One line for each of my active shares that `match` selects (all of them by default), with Stop. Shows nothing while the feature is off. */
export default function ShareBanner({ match = () => true, className = '' }: { match?: (share: StoredShare) => boolean; className?: string }) {
  const { enabled, shares, stop } = useLiveShares()
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [showing, setShowing] = useState<StoredShare | null>(null)
  const mine = shares.filter(match)
  if (!enabled || mine.length === 0) return null

  async function stopSharing(id: string) {
    setBusy(true)
    setErrors([])
    try {
      await stop(id)
    } catch (error) {
      setErrors(errorMessages(error, 'Could not stop sharing. Check your connection and try again.'))
    }
    setBusy(false)
  }

  return (
    <>
      {mine.map((share) => (
        <section key={share.id} role="status" aria-label="Live location sharing" className={`shrink-0 border-b border-warn-line bg-warn-soft px-5 py-1 text-sm ${className}`}>
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 font-medium">You are sharing live location with {share.label} · ends {formatTime(share.expiresAt)}</p>
            <div className="flex shrink-0 gap-x-3">
              {share.audience === 'LINK' && share.linkToken && (
                <button type="button" className="min-h-11 font-bold text-link underline" onClick={() => setShowing(share)}>Show link</button>
              )}
              <button type="button" className="min-h-11 font-bold text-link underline" disabled={busy} onClick={() => stopSharing(share.id)}>Stop</button>
            </div>
          </div>
        </section>
      ))}
      <ErrorList messages={errors} />
      {showing && <LiveShareSheet target={{ audience: 'LINK', label: LINK_LABEL }} onClose={() => setShowing(null)} />}
    </>
  )
}
