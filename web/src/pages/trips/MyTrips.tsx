import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages, type Trip } from '../../api'
import { useAuth } from '../../auth'
import { AlertIcon, EmptyState, LoadFailed, Loading } from '../../components'
import { DestinationPhoto } from '../../destinations'
import { formatDateRangeShort, isOpenTrip } from '../../dates'
import { removeGuestTrip, useGuestTrips } from '../../guestTrips'
import { LOOKING_FOR_LABEL, MODE_LABEL } from '../../labels'
import { useApiData } from '../../useApiData'

// account: a trip on the server. guest: a trip saved on this device by someone who is not logged in.
// pending: a device trip shown to a logged-in person while it waits to move into the account.
type Kind = 'account' | 'guest' | 'pending'

const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', className: 'size-4', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function StatusChip({ open }: { open: boolean }) {
  return (
    <p className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-sm font-bold ${open ? 'bg-primary text-on-primary' : 'bg-surface-muted text-muted'}`}>
      {open ? <svg {...ICON}><path d="M5 12.5l4.5 4.5L19 7" /></svg> : <svg {...ICON}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>}
      {open ? 'Open' : 'Closed'}
    </p>
  )
}

function MyTripCard({ trip, kind, close }: { trip: Trip; kind: Kind; close: () => Promise<void> }) {
  const [errors, setErrors] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const title = `${trip.sourceCity.name} → ${trip.destCity.name}`
  const onDevice = kind !== 'account'

  async function confirmClose() {
    setBusy(true)
    setErrors([])
    try {
      await close()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  const open = trip.status === 'OPEN'
  return (
    <article aria-label={title} className="overflow-hidden rounded-3xl bg-surface">
      {open ? (
        <DestinationPhoto city={trip.destCity.name} className="flex h-40 flex-col justify-end p-4">
          <div className="absolute right-3 top-3"><StatusChip open /></div>
          <h2 className="text-[1.375rem] leading-7 font-extrabold tracking-tight">{title}</h2>
          <p className="text-sm font-medium">{formatDateRangeShort(trip.dateFrom, trip.dateTo)}</p>
        </DestinationPhoto>
      ) : (
        <div className="flex items-start justify-between gap-3 p-4 pb-0 text-muted">
          <div>
            <h2 className="text-[1.0625rem] leading-snug font-bold">{title}</h2>
            <p className="text-sm font-medium">{formatDateRangeShort(trip.dateFrom, trip.dateTo)}</p>
          </div>
          <StatusChip open={false} />
        </div>
      )}
      <div className="p-4">
        <div className="flex flex-wrap gap-2">
          <span className="chip">{MODE_LABEL[trip.mode]}</span>
          <span className="chip">Looking for: {LOOKING_FOR_LABEL[trip.lookingFor]}</span>
        </div>
        {trip.note && <p className="mt-3">{trip.note}</p>}
        {errors.length > 0 && <div role="alert" className="error">{errors.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}</div>}
        {open && (confirming ? (
          <div className="mt-3 rounded-2xl bg-primary-soft p-4">
            <p className="font-medium">{onDevice ? 'Remove this trip? It is only saved on this phone.' : 'Close this trip? Travellers will no longer find it.'}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={confirmClose}>{onDevice ? 'Yes, remove trip' : 'Yes, close trip'}</button>
              <button type="button" className="btn-secondary btn-sm" disabled={busy} autoFocus onClick={() => (setConfirming(false), queueMicrotask(() => closeButton.current?.focus()))}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {kind === 'guest' && <Link to="/login" state={{ from: '/trips' }} className="btn grow">Log in to find companions</Link>}
            {kind === 'account' && isOpenTrip(trip) && <Link to={`/search?trip=${trip.id}`} className="btn grow">Find companions</Link>}
            <button ref={closeButton} type="button" className="inline-flex min-h-11 items-center px-3 font-bold text-link underline-offset-4 hover:underline" onClick={() => setConfirming(true)}>{onDevice ? 'Remove' : 'Close trip'}</button>
          </div>
        ))}
      </div>
    </article>
  )
}

/** Open trips first as photo cards, closed ones folded away underneath. */
function TripList({ trips, kind, close }: { trips: Trip[]; kind: Kind; close: (trip: Trip) => Promise<void> }) {
  const open = trips.filter((trip) => trip.status === 'OPEN')
  const closed = trips.filter((trip) => trip.status !== 'OPEN')
  const card = (trip: Trip) => <li key={trip.id}><MyTripCard trip={trip} kind={kind} close={() => close(trip)} /></li>
  return (
    <>
      <ul className="space-y-4 md:grid md:grid-cols-2 md:gap-4 md:space-y-0">{open.map(card)}</ul>
      {closed.length > 0 && (
        <details className="mt-4" open={open.length === 0}>
          <summary className="flex min-h-11 cursor-pointer items-center font-bold">Closed trips ({closed.length})</summary>
          <ul className="mt-2 space-y-3 md:grid md:grid-cols-2 md:gap-4 md:space-y-0">{closed.map(card)}</ul>
        </details>
      )}
    </>
  )
}

function Page({ children, showPost }: { children: ReactNode; showPost: boolean }) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="h1">My trips</h1>
        {showPost && <Link to="/trips/new" className="btn-secondary btn-sm">Post a trip</Link>}
      </div>
      <div className="mt-4 space-y-4">{children}</div>
    </div>
  )
}

const emptyState = (
  <EmptyState
    title="You have not posted any trips yet."
    action={<Link to="/trips/new" className="btn">Post a trip</Link>}
  >
    <p>Post where and when you are going, and travellers going to the same place on those dates can find you.</p>
  </EmptyState>
)

function GuestMyTrips() {
  const trips = useGuestTrips()
  return (
    <Page showPost={trips.length > 0}>
      <p className="flex flex-wrap items-center gap-x-3 rounded-2xl bg-primary-soft p-4 text-sm font-medium">
        These trips are saved on this phone. Log in to keep them and meet travellers.
        <Link to="/login" state={{ from: '/trips' }} className="inline-flex min-h-11 items-center font-bold text-link underline">Log in</Link>
      </p>
      {trips.length === 0 ? emptyState : <TripList trips={trips} kind="guest" close={async (trip) => removeGuestTrip(trip.id)} />}
    </Page>
  )
}

function AccountMyTrips() {
  const { data, error, loading, setData, retry } = useApiData<Trip[]>('/trips/mine')
  const pending = useGuestTrips()
  // When a sync moves trips off the device, load the list again so they show up in the account.
  const previous = useRef(pending.length)
  useEffect(() => {
    if (pending.length < previous.current) retry()
    previous.current = pending.length
    // eslint-disable-next-line react-hooks/exhaustive-deps -- retry is a new function on every render; only the count matters
  }, [pending.length])

  const closeTrip = async (trip: Trip) => {
    await api(`/trips/${trip.id}/close`, { method: 'POST' })
    setData(data!.map((t) => (t.id === trip.id ? { ...t, status: 'CLOSED' } : t)))
  }
  const empty = data && data.length === 0 && pending.length === 0
  return (
    <Page showPost={!empty}>
      {pending.length > 0 && (
        <section aria-labelledby="pending-heading" className="space-y-3">
          <h2 id="pending-heading" className="text-xl font-bold">Saved on this phone, not yet in your account</h2>
          <TripList trips={pending} kind="pending" close={async (trip) => removeGuestTrip(trip.id)} />
        </section>
      )}
      {loading && <Loading rows={2} className="h-52" />}
      {error && <LoadFailed messages={error} onRetry={retry} />}
      {empty && emptyState}
      {data && data.length > 0 && <TripList trips={data} kind="account" close={closeTrip} />}
    </Page>
  )
}

export default function MyTrips() {
  return useAuth().user ? <AccountMyTrips /> : <GuestMyTrips />
}
