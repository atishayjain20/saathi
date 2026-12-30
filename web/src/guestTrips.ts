import { useEffect, useRef, useSyncExternalStore } from 'react'
import { api, ApiError, errorMessages, type Trip } from './api'
import { todayIST } from './dates'

// A guest's trips live only on this device until they log in (docs/guest-mode-plan.md). Same shape as a server Trip,
// newest first; the `local-` id prefix tells them apart from server trips.
const KEY = 'saathi.guestTrips'

/** Mirrors the server's limit of open trips per person (api/src/trips/trips.service.ts). */
export const MAX_OPEN_TRIPS = 10
export const LIMIT_MESSAGE = 'You already have 10 open trips. Close one to post another.'

export function loadGuestTrips(): Trip[] {
  return parse(localStorage.getItem(KEY))
}

function parse(raw: string | null): Trip[] {
  try {
    const trips: unknown = raw && JSON.parse(raw)
    return Array.isArray(trips) ? trips : []
  } catch {
    return [] // the server validates again on sync, so a broken value is safe to drop
  }
}

const listeners = new Set<() => void>()
function save(trips: Trip[]) {
  if (trips.length > 0) localStorage.setItem(KEY, JSON.stringify(trips))
  else localStorage.removeItem(KEY)
  listeners.forEach((listener) => listener())
}

export function addGuestTrip(trip: Omit<Trip, 'id' | 'status'>) {
  save([{ ...trip, id: `local-${crypto.randomUUID()}`, status: 'OPEN' }, ...loadGuestTrips()])
}

/** Re-reads storage first, so a change made in another tab is kept. */
export function removeGuestTrip(id: string) {
  save(loadGuestTrips().filter((trip) => trip.id !== id))
}

export const clearGuestTrips = () => save([])

let cachedRaw: string | null = null
let cachedTrips: Trip[] = []
function snapshot() {
  const raw = localStorage.getItem(KEY)
  if (raw !== cachedRaw) [cachedRaw, cachedTrips] = [raw, parse(raw)] // same array until the value changes, or React re-renders forever
  return cachedTrips
}
function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener('storage', onChange) // another tab
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onChange)
  }
}
export const useGuestTrips = () => useSyncExternalStore(subscribe, snapshot)

/** Calls `reload` when a sync moves trips off the device, so a page showing the account's trips picks them up. */
export function useReloadWhenGuestTripsMove(reload: () => void) {
  const count = useGuestTrips().length
  const previous = useRef(count)
  useEffect(() => {
    if (count < previous.current) reload()
    previous.current = count
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload is a new function on every render; only the count matters
  }, [count])
}

type TripFields = Pick<Trip, 'sourceCity' | 'destCity' | 'dateFrom' | 'dateTo' | 'dateFlex' | 'includeNearby' | 'mode' | 'lookingFor' | 'note'>

/** The POST /trips body; the trip form and the sync send the same one. */
export const tripBody = (trip: TripFields) => ({
  sourceCityId: trip.sourceCity.id,
  destCityId: trip.destCity.id,
  dateFrom: trip.dateFrom,
  dateTo: trip.dateTo,
  ...(trip.dateFlex !== 'FIXED' && { dateFlex: trip.dateFlex }), // fixed is the server's default
  ...(trip.includeNearby === false && { includeNearby: false }), // on is the server's default
  mode: trip.mode,
  lookingFor: trip.lookingFor,
  ...(trip.note?.trim() && { note: trip.note.trim() }),
})

export interface SyncResult {
  added: number
  alreadyThere: number
  expired: number
  /** Trips still on the device, with why. */
  failed: { trip: Trip; message: string }[]
  /** Set when /trips/mine could not be read: nothing was sent. */
  error?: string
}

const day = (date: string) => date.slice(0, 10)
const sameTrip = (a: TripFields, b: TripFields) =>
  a.sourceCity.id === b.sourceCity.id && a.destCity.id === b.destCity.id && day(a.dateFrom) === day(b.dateFrom) && day(a.dateTo) === day(b.dateTo) && (a.dateFlex ?? 'FIXED') === (b.dateFlex ?? 'FIXED') && (a.includeNearby ?? true) === (b.includeNearby ?? true) && a.mode === b.mode && a.lookingFor === b.lookingFor

async function run(): Promise<SyncResult> {
  const result: SyncResult = { added: 0, alreadyThere: 0, expired: 0, failed: [] }
  const trips = loadGuestTrips() // read inside the lock: a tab that waited finds what the first tab left
  if (trips.length === 0) return result
  let mine: Trip[]
  try {
    mine = await api<Trip[]>('/trips/mine')
  } catch (error) {
    return { ...result, error: errorMessages(error).join(' ') }
  }
  const today = todayIST()
  const oldestFirst = [...trips].reverse() // the server lists newest first, like the guest saw them
  for (const [index, trip] of oldestFirst.entries()) {
    const flexible = trip.dateFlex === 'WEEKENDS' || trip.dateFlex === 'ANYTIME'
    if (mine.some((existing) => existing.status === 'OPEN' && sameTrip(existing, trip))) {
      removeGuestTrip(trip.id)
      result.alreadyThere++
    } else if (day(trip.dateFrom) < today && !(flexible && day(trip.dateTo) >= today)) {
      removeGuestTrip(trip.id)
      result.expired++
    } else {
      // A flexible window that already started is still open: send it from today (Any weekend always saves today as its start).
      const sent = day(trip.dateFrom) < today ? { ...trip, dateFrom: today } : trip
      try {
        await api('/trips', { method: 'POST', body: tripBody(sent) })
        removeGuestTrip(trip.id)
        mine.push(sent)
        result.added++
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0
        const message = status === 409 ? LIMIT_MESSAGE : errorMessages(error).join(' ')
        // The limit, a server that is down, or a session that ended affect every trip still to send, so stop.
        if (status === 409 || status === 0 || status === 401 || status >= 500) {
          result.failed.push(...oldestFirst.slice(index).map((rest) => ({ trip: rest, message })))
          break
        }
        result.failed.push({ trip, message }) // 400/403 for this trip only: keep it, carry on
      }
    }
  }
  return result
}

// One run at a time: the Web Lock covers other tabs, the shared promise covers this tab (StrictMode, double taps).
let syncing: Promise<SyncResult> | null = null
export function syncGuestTrips() {
  syncing ??= ('locks' in navigator ? navigator.locks.request('saathi-guest-sync', run) : run()).finally(() => {
    syncing = null
  })
  return syncing
}
