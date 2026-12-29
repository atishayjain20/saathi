import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, BASE_URL, type LocationAudience, type ShareView, type StartedShare } from '../api'
import { useAuth } from '../auth'
import { formatTime } from '../dates'
import { LiveLocation } from '../native/liveLocation'
import { useSocketEvent } from '../realtime'
import { nativeAvailable } from './location'
import { isActive, loadShares, postPoint, saveShares, shouldSend, type Duration, type SentPoint, type StoredShare } from './liveShares'

/** Who a share goes to. `label` names them in the banner: "Ravi", "the Manali group". */
export type ShareTarget =
  | { audience: 'MATCH'; requestId: string; label: string }
  | { audience: 'GROUP'; tripId: string; label: string }
  | { audience: 'LINK'; label: string }

interface LiveShares {
  /** The server has live location switched on. Every live location screen stays hidden while this is false. */
  enabled: boolean
  /** Active shares of this person: the ones this phone runs, and the ones another device started. */
  shares: StoredShare[]
  start: (target: ShareTarget, hours: Duration, signal?: AbortSignal) => Promise<StoredShare>
  stop: (id: string) => Promise<void>
}

const OFF: LiveShares = { enabled: false, shares: [], start: () => Promise.reject(new Error('Not signed in')), stop: () => Promise.resolve() }
const LiveSharesContext = createContext<LiveShares>(OFF)
export const useLiveShares = () => useContext(LiveSharesContext)

export const LINK_LABEL = 'anyone with your family link'
const LABEL_FOR: Record<LocationAudience, string> = { MATCH: 'your match', GROUP: 'your group', LINK: LINK_LABEL }

const sameTarget = (a: Pick<StoredShare, 'audience' | 'requestId' | 'tripId'>, b: Pick<StoredShare, 'audience' | 'requestId' | 'tripId'>) =>
  a.audience === b.audience && a.requestId === b.requestId && a.tripId === b.tripId

/** The active share for a chat, a group or the family link, if there is one. */
export const shareFor = (shares: StoredShare[], target: ShareTarget) =>
  shares.find((s) => sameTarget(s, { audience: target.audience, requestId: 'requestId' in target ? target.requestId : null, tripId: 'tripId' in target ? target.tripId : null }))

const fromServer = (view: ShareView): StoredShare => ({ ...view, label: LABEL_FOR[view.audience] })

/**
 * Keeps this person's live shares running: asks the server whether the feature is on, matches the saved shares with the
 * server's list, and sends points. On the Android app the native service sends them (also when the app is closed); on the
 * web and iPhone this page does, only while it is open.
 */
export function LiveSharesProvider({ children }: { children: ReactNode }) {
  const userId = useAuth().user?.id
  const [state, setState] = useState(() => ({ userId, enabled: false, shares: loadShares(userId) }))
  const [native, setNative] = useState<'unknown' | 'running' | 'failed'>('unknown')
  const [visibleCount, setVisibleCount] = useState(0)
  // A different person (or nobody) is signed in: start from what this phone saved for them.
  if (state.userId !== userId) setState({ userId, enabled: false, shares: loadShares(userId) })
  const { shares } = state
  const sharesRef = useRef(shares)
  const userRef = useRef(userId)
  useEffect(() => {
    sharesRef.current = shares
    userRef.current = userId
  })

  const update = useCallback(
    (change: (current: StoredShare[]) => StoredShare[]) => {
      const next = change(sharesRef.current)
      sharesRef.current = next
      setState((s) => ({ ...s, shares: next }))
      if (userRef.current) saveShares(userRef.current, next)
    },
    [],
  )

  const sync = useCallback(() => {
    if (!userId) return
    api<{ enabled: boolean }>('/location-shares/config')
      .then(({ enabled }) => {
        if (userRef.current !== userId) return
        setState((s) => ({ ...s, enabled }))
        if (!enabled) return
        const known = new Set(sharesRef.current.map((s) => s.id)) // a share started while we waited is not on this list yet
        return api<ShareView[]>('/location-shares/mine').then((mine) => {
          if (userRef.current !== userId) return
          update((current) => {
            const onServer = new Set(mine.map((m) => m.id))
            const kept = current.filter((s) => onServer.has(s.id) || !known.has(s.id))
            const keptIds = new Set(kept.map((s) => s.id))
            const added = mine.filter((m) => !keptIds.has(m.id)).map(fromServer)
            return kept.length === current.length && added.length === 0 ? current : [...kept, ...added]
          })
        })
      })
      .catch(() => {
        // Offline or the server is asleep: keep what is on screen; the next reconnect asks again.
      })
  }, [userId, update])

  useEffect(sync, [sync])
  useSocketEvent('reconnected', sync)
  // Back in the app (also the moment the Android service may be started again), look again.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && (setVisibleCount((n) => n + 1), sync())
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [sync])

  // A share that ran out leaves the screen without waiting for the server.
  const nextExpiry = shares.length ? Math.min(...shares.map((s) => Date.parse(s.expiresAt))) : null
  useEffect(() => {
    if (nextExpiry === null) return
    const timer = setTimeout(() => update((current) => current.filter((s) => isActive(s))), Math.max(0, nextExpiry - Date.now()) + 50)
    return () => clearTimeout(timer)
  }, [nextExpiry, update])

  const keyed = shares.filter((s) => s.key)
  const signature = keyed.map((s) => `${s.id}:${s.key}:${s.expiresAt}`).join('|')
  const useNativeService = nativeAvailable()

  // Android app: hand the shares to the native service. The call is made only while the app is visible (Android refuses to
  // start a location service from the background). The service stops itself at expiry, so nothing is sent when shares run out here.
  useEffect(() => {
    if (!userId || keyed.length === 0 || !useNativeService || document.visibilityState !== 'visible') return
    let current = true
    const until = formatTime(new Date(Math.max(...keyed.map((s) => Date.parse(s.expiresAt)))).toISOString())
    LiveLocation.start({
      apiUrl: BASE_URL,
      shares: keyed.map((s) => ({ id: s.id, key: s.key!, expiresAt: s.expiresAt })),
      notificationTitle: 'Sharing live location',
      notificationText: `With ${[...new Set(keyed.map((s) => s.label))].join(', ')} until ${until}. Tap Stop to end.`,
    }).then(
      () => current && setNative('running'),
      () => current && setNative('failed'), // for example no permission yet: this page sends the points instead
    )
    return () => {
      current = false
    }
    // `signature` stands for `keyed`, which is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, signature, useNativeService, visibleCount])

  // Web, iPhone, or an app build without the plugin: this page watches the position while it is open.
  const watching = !!userId && keyed.length > 0 && (!useNativeService || native === 'failed')
  useEffect(() => {
    if (!watching || !navigator.geolocation) return
    let last: SentPoint | null = null
    const watchId = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const point = { lat: coords.latitude, lng: coords.longitude, at: timestamp }
        if (!shouldSend(last, point)) return
        last = point
        for (const share of sharesRef.current) {
          if (!share.key) continue
          void postPoint(share, { ...point, accuracyM: coords.accuracy }).then((result) => {
            if (result === 'gone') update((current) => current.filter((s) => s.id !== share.id))
          })
        }
      },
      () => {}, // no reading now (no signal, permission taken back): the next reading is tried when it comes
      { enableHighAccuracy: true, maximumAge: 15000 },
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [watching, signature, update])

  const start = useCallback<LiveShares['start']>(
    async (target, hours, signal) => {
      const body = { audience: target.audience, durationHours: hours, ...('requestId' in target && { requestId: target.requestId }), ...('tripId' in target && { tripId: target.tripId }) }
      const result = await api<StartedShare>('/location-shares', { method: 'POST', body, signal })
      const share: StoredShare = {
        id: result.share.id,
        audience: result.share.audience,
        requestId: result.share.requestId,
        tripId: result.share.tripId,
        expiresAt: result.share.expiresAt,
        key: result.deviceKey,
        linkToken: result.linkToken,
        label: target.label,
      }
      // Starting again for the same chat, group or link replaces the old share on the server, so it goes here too.
      update((current) => [...current.filter((s) => !sameTarget(s, share)), share])
      return share
    },
    [update],
  )

  const stop = useCallback<LiveShares['stop']>(
    async (id) => {
      try {
        await api(`/location-shares/${id}/stop`, { method: 'POST' })
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error // 404: it is already gone
      }
      if (nativeAvailable()) LiveLocation.stop({ id }).catch(() => {})
      update((current) => current.filter((s) => s.id !== id))
    },
    [update],
  )

  const value = useMemo(() => ({ enabled: state.enabled, shares, start, stop }), [state.enabled, shares, start, stop])
  return <LiveSharesContext value={value}>{children}</LiveSharesContext>
}
