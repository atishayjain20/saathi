import { BASE_URL, type LocationAudience } from '../api'
import { LiveLocation } from '../native/liveLocation'
import { nativeAvailable } from './location'

const KEY = 'saathi.liveShares'
export const DURATIONS = [1, 4, 8] as const
export type Duration = (typeof DURATIONS)[number]

/** A point is sent when the person moved this far, or this long passed, since the last one sent. */
const SEND_DISTANCE_M = 50
const SEND_INTERVAL_MS = 120_000

export interface StoredShare {
  id: string
  audience: LocationAudience
  requestId: string | null
  tripId: string | null
  expiresAt: string
  /** The device key. Missing for a share another device of this person started: it can be stopped here, but not fed from here. */
  key?: string
  linkToken?: string
  /** Who sees it, for the banner: "Ravi", "the Manali group". */
  label: string
}

export const isActive = (share: Pick<StoredShare, 'expiresAt'>, now = Date.now()) => Date.parse(share.expiresAt) > now

/** The shares this phone started for `userId` that have not run out. Another person's shares are not shown to this one. */
export function loadShares(userId: string | undefined, now = Date.now()): StoredShare[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!userId || data?.v !== 1 || data.userId !== userId || !Array.isArray(data.shares)) return []
    return (data.shares as StoredShare[]).filter((s) => typeof s?.id === 'string' && isActive(s, now))
  } catch {
    return []
  }
}

export const saveShares = (userId: string, shares: StoredShare[]) => localStorage.setItem(KEY, JSON.stringify({ v: 1, userId, shares }))
export const clearShares = () => localStorage.removeItem(KEY)

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

export interface SentPoint {
  lat: number
  lng: number
  /** Milliseconds. */
  at: number
}

export const shouldSend = (last: SentPoint | null, next: SentPoint) => !last || distanceM(last, next) >= SEND_DISTANCE_M || next.at - last.at >= SEND_INTERVAL_MS

/** `gone`: the server ended or does not know this share (stop sending). `retry`: a network or server problem (try the next point). */
export async function postPoint(share: StoredShare, point: SentPoint & { accuracyM: number }): Promise<'ok' | 'gone' | 'retry'> {
  try {
    // Plain fetch with the device key, not `api`: the person's login token is neither needed nor wanted here.
    const response = await fetch(`${BASE_URL}/location-shares/${share.id}/points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Share-Key': share.key ?? '' },
      body: JSON.stringify({ lat: point.lat, lng: point.lng, accuracyM: Math.min(Math.round(point.accuracyM), 10000), at: new Date(point.at).toISOString() }),
    })
    if (response.status === 404 || response.status === 410 || response.status === 401) return 'gone'
    return response.ok ? 'ok' : 'retry'
  } catch {
    return 'retry'
  }
}

/** The page a family member opens. The token sits after # so it never reaches a server log. */
export function familyLink(token: string) {
  const root = import.meta.env.VITE_WEB_URL ?? `${window.location.origin}${import.meta.env.BASE_URL}`
  return `${root.endsWith('/') ? root : `${root}/`}live#${token}`
}

/**
 * Log out or account deletion: end every share this phone started and forget them. Uses each share's device key,
 * so it works after the login token is gone. The server is told in the background.
 */
export function endSharesOnDevice() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    for (const share of (data?.shares ?? []) as StoredShare[]) {
      if (share.key) fetch(`${BASE_URL}/location-shares/${share.id}/end`, { method: 'POST', headers: { 'X-Share-Key': share.key }, keepalive: true }).catch(() => {})
    }
  } catch {
    // Damaged data: nothing to end from here; the shares run out by themselves.
  }
  if (nativeAvailable()) LiveLocation.stop().catch(() => {})
  clearShares()
}
