import { useCallback, useEffect, useState } from 'react'
import { api, type ViewerShare } from '../api'
import { formatTime } from '../dates'
import { useSocketEvent } from '../realtime'
import LiveMap from './LiveMap'
import { useLiveShares } from './LiveSharesProvider'
import { mapsUrl } from './sos'
import { agoText } from './time'

const TICK_MS = 30_000
const OUT_OF_DATE_MS = 5 * 60_000
const GREY_MS = 15 * 60_000

export const accuracyText = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`)

/** One person's live location: who, how old, how accurate, when it ends, a map and a Google Maps link. Also used by the family link page. */
export function SharedLocation({ name, share }: { name: string; share: Pick<ViewerShare, 'lat' | 'lng' | 'accuracyM' | 'pointAt' | 'expiresAt'> }) {
  const [now, setNow] = useState(() => Date.now())
  const [showMap, setShowMap] = useState(true)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const { lat, lng, accuracyM, pointAt } = share
  const age = pointAt ? now - Date.parse(pointAt) : 0
  return (
    <>
      <h2 className="text-base font-bold">{name} is sharing live location</h2>
      {lat !== null && lng !== null && pointAt ? (
        <>
          <p>
            updated {agoText(Date.parse(pointAt), now)}
            {accuracyM !== null && ` · accurate to about ${accuracyText(accuracyM)}`} · ends {formatTime(share.expiresAt)}
          </p>
          {age > OUT_OF_DATE_MS && <p className="font-semibold">Location may be out of date</p>}
          {showMap && <LiveMap lat={lat} lng={lng} accuracyM={accuracyM} label={`Map of ${name}'s location`} className={`mt-2 ${age > GREY_MS ? 'opacity-50 grayscale' : ''}`} />}
          <div className="flex flex-wrap gap-x-4">
            <a href={mapsUrl(lat, lng)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold text-link underline">Open in Google Maps</a>
            <button type="button" className="min-h-11 font-bold text-link underline" onClick={() => setShowMap(!showMap)}>{showMap ? 'Hide map' : 'Show map'}</button>
          </div>
        </>
      ) : (
        <p>Waiting for the first location…</p>
      )}
    </>
  )
}

type Scope = { requestId: string } | { tripId: string }

/**
 * The live locations other people share in this chat or group. Hidden while the server has the feature off.
 * `nameOf` turns the sharer's id into a name.
 */
export default function LiveLocationCard({ scope, nameOf }: { scope: Scope; nameOf: (ownerId: string) => string }) {
  const { enabled } = useLiveShares()
  const [shares, setShares] = useState<ViewerShare[]>([])
  const [now, setNow] = useState(() => Date.now())
  const query = 'requestId' in scope ? `requestId=${encodeURIComponent(scope.requestId)}` : `tripId=${encodeURIComponent(scope.tripId)}`
  const inScope = (event: { requestId: string | null; tripId: string | null }) => ('requestId' in scope ? event.requestId === scope.requestId : event.tripId === scope.tripId)

  const load = useCallback(() => {
    if (!enabled) return
    api<ViewerShare[]>(`/location-shares?${query}`).then(setShares, () => {}) // quiet: what is on screen stays if this fails
  }, [enabled, query])
  useEffect(load, [load])
  useSocketEvent('reconnected', load)
  useSocketEvent('request-updated', (event) => 'requestId' in scope && event.requestId === scope.requestId && load())
  useSocketEvent('group-updated', (event) => 'tripId' in scope && event.tripId === scope.tripId && load())
  useSocketEvent('location-updated', (event) => {
    if (inScope(event)) setShares((current) => [...current.filter((s) => s.id !== event.share.id), event.share])
  })
  useSocketEvent('location-ended', (event) => {
    if (inScope(event)) setShares((current) => current.filter((s) => s.id !== event.shareId))
  })

  // Re-check expiry and age on a timer, so a share that ran out leaves the screen without a message from the server.
  const waiting = shares.length > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [waiting])

  const active = enabled ? shares.filter((s) => Date.parse(s.expiresAt) > now) : []
  return (
    <>
      {active.map((share) => (
        <section key={share.id} aria-label={`${nameOf(share.ownerId)} live location`} className="-mx-5 shrink-0 border-b border-line bg-primary-soft px-5 py-2 text-sm">
          <SharedLocation name={nameOf(share.ownerId)} share={share} />
        </section>
      ))}
    </>
  )
}
