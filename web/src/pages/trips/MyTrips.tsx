import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, errorMessages, type Trip, type TripTrain } from '../../api'
import { useAuth } from '../../auth'
import { AlertIcon, ConfirmDialog, EmptyState, ErrorList, LoadFailed, Loading } from '../../components'
import { DestinationPhoto } from '../../destinations'
import { formatDate, formatTripDates, isOpenTrip } from '../../dates'
import { removeGuestTrip, useGuestTrips, useReloadWhenGuestTripsMove } from '../../guestTrips'
import { LOOKING_FOR_LABEL, MAX_GROUP_MEMBERS, MODE_LABEL } from '../../labels'
import { useApiData } from '../../useApiData'
import { shareTripOnWhatsApp } from './SharedTrip'

// account: a trip on the server. guest: a trip saved on this device by someone who is not logged in.
// pending: a device trip shown to a logged-in person while it waits to move into the account.
type Kind = 'account' | 'guest' | 'pending'

const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', className: 'size-4', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** `ended` is a closed group trip: closing the trip ends the group chat, so the word says more than "Closed". */
function StatusChip({ open, ended = false }: { open: boolean; ended?: boolean }) {
  return (
    <p className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-sm font-bold ${open ? 'bg-primary text-on-primary' : 'bg-surface-muted text-muted'}`}>
      {open ? <svg {...ICON}><path d="M5 12.5l4.5 4.5L19 7" /></svg> : <svg {...ICON}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>}
      {open ? 'Open' : ended ? 'Ended' : 'Closed'}
    </p>
  )
}

/** Save or remove the train ticket of a trip in the account. Removing needs no ticket check, so it always works; adding or replacing needs `enabled`. */
interface TrainTools {
  enabled: boolean
  save: (trip: Trip, pnr: string) => Promise<void>
  remove: (trip: Trip) => Promise<void>
}

const trainLine = ({ number, name, date, coach }: TripTrain) =>
  `Train ${number}${name ? ` ${name}` : ''} · ${formatDate(date).replace(/ \d{4}$/, '')} · ${coach ? `Coach ${coach}` : 'coach after confirmation'}`

/** The PNR is typed, sent once and cleared from the field at once. Only the train the server read from it is shown or kept. */
/** `canChange` is false on a trip that is over or closed, or while the ticket check is off: the saved train can still be removed, but not replaced and nothing new is added. */
function TrainTicket({ trip, tools, canChange }: { trip: Trip; tools: TrainTools; canChange: boolean }) {
  const { train } = trip
  const [pnr, setPnr] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const id = useId()
  const summary = useRef<HTMLParagraphElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const update = useRef<HTMLButtonElement>(null)
  // The control that had focus is gone after most steps here, so name where focus goes next.
  const focusNext = useRef<'summary' | 'input' | 'update' | null>(null)
  useEffect(() => {
    if (focusNext.current) ({ summary, input, update })[focusNext.current].current?.focus()
    focusNext.current = null
  })

  async function run(work: () => Promise<void>, done: string, next: 'summary' | 'input') {
    setBusy(true)
    setErrors([])
    try {
      await work()
      setEditing(false)
      setStatus(done)
      focusNext.current = next
    } catch (error) {
      setErrors(errorMessages(error))
      setStatus('')
      focusNext.current = train && !editing ? 'update' : 'input'
    } finally {
      setBusy(false)
    }
  }

  function check(event: FormEvent) {
    event.preventDefault()
    if (!/^\d{10}$/.test(pnr)) {
      setErrors(['PNR must be 10 digits'])
      return
    }
    const value = pnr
    setPnr('')
    setStatus('Checking your ticket…')
    void run(() => tools.save(trip, value), 'Ticket saved.', 'summary')
  }

  return (
    <section aria-label="Train ticket" className="mt-3 rounded-2xl bg-surface-muted p-4">
      {train && !editing ? (
        <>
          <p ref={summary} tabIndex={-1} className="font-semibold outline-none">{trainLine(train)}</p>
          {canChange && !train.coach && <p className="hint">Add the ticket again once confirmed to show your coach</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {canChange && <button ref={update} type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => (setEditing(true), setStatus(''), setErrors([]), (focusNext.current = 'input'))}>Update</button>}
            <button type="button" className="inline-flex min-h-11 items-center px-3 font-bold text-link underline-offset-4 hover:underline disabled:opacity-60" disabled={busy} onClick={() => void run(() => tools.remove(trip), 'Ticket removed.', 'input')}>Remove</button>
          </div>
        </>
      ) : (
        <form onSubmit={check} noValidate>
          <h3 className="font-bold">{train ? 'Update train ticket' : 'Add train ticket'}</h3>
          <label htmlFor={id} className="label mt-2">PNR (10 digits)</label>
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              id={id}
              className="field min-w-0 grow basis-40"
              inputMode="numeric"
              pattern="[0-9]{10}"
              autoComplete="off"
              enterKeyHint="go"
              aria-describedby={`${id}-hint`}
              value={pnr}
              onChange={(event) => setPnr(event.target.value.replace(/\D/g, '').slice(0, 10))}
            />
            <button type="submit" className="btn btn-sm" disabled={busy}>Check ticket</button>
            {editing && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => (setEditing(false), setPnr(''), setErrors([]), (focusNext.current = 'update'))}>Cancel</button>}
          </div>
          <p id={`${id}-hint`} className="hint">We check it once and never store it. Then travellers on your train can find you.</p>
        </form>
      )}
      <p role="status" className={status ? 'mt-2 text-sm font-medium' : 'sr-only'}>{status}</p>
      <ErrorList messages={errors} />
    </section>
  )
}

/** Share a trip on WhatsApp, or stop every shared link to it. Given only for a trip in the account. */
interface ShareTools {
  share: (trip: Trip) => Promise<void>
  stop: (trip: Trip) => Promise<void>
}

/** `makeGroup` and `shareTools` are given only for a trip in the account: a guest's or a waiting device trip has no group and no link. */
function MyTripCard({ trip, kind, close, makeGroup, trainTools, shareTools }: { trip: Trip; kind: Kind; close: () => Promise<void>; makeGroup?: () => Promise<void>; trainTools?: TrainTools; shareTools?: ShareTools }) {
  const [errors, setErrors] = useState<string[]>([])
  const [needsVerify, setNeedsVerify] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [asking, setAsking] = useState(false)
  const [justMadeGroup, setJustMadeGroup] = useState(false)
  const [busy, setBusy] = useState(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const openGroup = useRef<HTMLAnchorElement>(null)
  const title = `${trip.sourceCity.name} → ${trip.destCity.name}`
  const onDevice = kind !== 'account'

  async function runShare(work: (trip: Trip) => Promise<void>) {
    setErrors([])
    setNeedsVerify(false)
    try {
      await work(trip)
    } catch (error) {
      setErrors(errorMessages(error))
    }
  }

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

  // The "Make it a group trip" button is gone once it worked, so the dialog cannot hand focus back to it; the new link takes it.
  useEffect(() => {
    if (justMadeGroup) openGroup.current?.focus()
  }, [justMadeGroup])

  async function confirmGroup() {
    setErrors([])
    setNeedsVerify(false)
    try {
      await makeGroup!()
      setJustMadeGroup(true)
      setAsking(false)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 403)) throw error // the dialog shows it and stays open
      const messages = errorMessages(error)
      setErrors(messages)
      setNeedsVerify(messages.some((message) => /verify/i.test(message)))
      setAsking(false)
    }
  }

  // A trip past its end date counts as closed, even though it was never closed by hand.
  const open = isOpenTrip(trip)
  const group = trip.group
  const ended = !!group && trip.status === 'CLOSED'
  return (
    <article aria-label={title} className="overflow-hidden rounded-3xl bg-surface">
      {open ? (
        <DestinationPhoto city={trip.destCity.name} className="flex h-40 flex-col justify-end p-4">
          <div className="absolute right-3 top-3"><StatusChip open /></div>
          <h2 className="text-[1.375rem] leading-7 font-extrabold tracking-tight">{title}</h2>
          <p className="text-sm font-medium">{formatTripDates(trip)}</p>
        </DestinationPhoto>
      ) : (
        <div className="flex items-start justify-between gap-3 p-4 pb-0 text-muted">
          <div>
            <h2 className="text-[1.0625rem] leading-snug font-bold">{title}</h2>
            <p className="text-sm font-medium">{formatTripDates(trip)}</p>
          </div>
          <StatusChip open={false} ended={ended} />
        </div>
      )}
      <div className="p-4">
        <div className="flex flex-wrap gap-2">
          <span className="chip">{MODE_LABEL[trip.mode]}</span>
          <span className="chip">Looking for: {LOOKING_FOR_LABEL[trip.lookingFor]}</span>
          {group && <span className="chip">{`Group · ${group.memberCount} of ${MAX_GROUP_MEMBERS}`}</span>}
          {group && !ended && group.pendingCount > 0 && <span className="chip bg-badge text-white">{group.pendingCount} {group.pendingCount === 1 ? 'request' : 'requests'}</span>}
        </div>
        {trip.note && <p className="mt-3">{trip.note}</p>}
        {errors.length > 0 && (
          <div role="alert" className="error">
            {errors.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
            {needsVerify && <Link to="/verify" className="inline-flex min-h-11 items-center font-bold text-link underline">Verify now</Link>}
          </div>
        )}
        {trip.mode === 'TRAIN' && trainTools && (trip.train || (open && trainTools.enabled)) && <TrainTicket trip={trip} tools={trainTools} canChange={open && trainTools.enabled} />}
        {open && (confirming ? (
          <div className="mt-3 rounded-2xl bg-primary-soft p-4">
            <p className="font-medium">
              {onDevice
                ? 'Remove this trip? It is only saved on this phone.'
                : group
                  ? 'Close this trip and end the group? This ends the group chat for everyone, and travellers will no longer find the trip.'
                  : 'Close this trip? Travellers will no longer find it.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={confirmClose}>{onDevice ? 'Yes, remove trip' : 'Yes, close trip'}</button>
              <button type="button" className="btn-secondary btn-sm" disabled={busy} autoFocus onClick={() => (setConfirming(false), queueMicrotask(() => closeButton.current?.focus()))}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {kind === 'guest' && <Link to="/login" state={{ from: '/trips' }} className="btn grow">Log in to find companions</Link>}
            {kind === 'account' && (group
              ? <Link ref={openGroup} to={`/groups/${trip.id}`} className="btn grow">Open group</Link>
              : <Link to={`/search?trip=${trip.id}`} className="btn grow">Find companions</Link>)}
            {makeGroup && !group && <button type="button" className="btn-secondary btn-sm" onClick={() => setAsking(true)}>Make it a group trip</button>}
            {shareTools && <button type="button" className="btn-secondary btn-sm" onClick={() => void runShare(shareTools.share)}>Share on WhatsApp</button>}
            {shareTools && trip.sharing && <button type="button" className="inline-flex min-h-11 items-center px-3 font-bold text-link underline-offset-4 hover:underline" onClick={() => void runShare(shareTools.stop)}>Stop shared links</button>}
            <button ref={closeButton} type="button" className="inline-flex min-h-11 items-center px-3 font-bold text-link underline-offset-4 hover:underline" onClick={() => setConfirming(true)}>{onDevice ? 'Remove' : 'Close trip'}</button>
          </div>
        ))}
        {/* A trip past its end date still has its group: members keep chatting until the host closes the trip. */}
        {!open && group && !ended && <Link to={`/groups/${trip.id}`} className="btn mt-3 w-full">Open group</Link>}
      </div>
      {asking && (
        <ConfirmDialog title="Make it a group trip?" confirmLabel="Yes, make it a group" onClose={() => setAsking(false)} onConfirm={confirmGroup}>
          <p>Up to {MAX_GROUP_MEMBERS} people including you. Travellers going to {trip.destCity.name} on these dates can ask to join; you approve each one. Everyone shares one group chat. You cannot turn it back.</p>
          <p className="mt-2">Your own deck for this trip turns off, because nobody can like a group trip. To keep meeting travellers one to one, post a solo trip too.</p>
        </ConfirmDialog>
      )}
    </article>
  )
}

/** Open trips first as photo cards, closed ones folded away underneath. */
function TripList({ trips, kind, close, makeGroup, trainTools, shareTools }: { trips: Trip[]; kind: Kind; close: (trip: Trip) => Promise<void>; makeGroup?: (trip: Trip) => Promise<void>; trainTools?: TrainTools; shareTools?: ShareTools }) {
  const open = trips.filter(isOpenTrip)
  const closed = trips.filter((trip) => !isOpenTrip(trip))
  const card = (trip: Trip) => <li key={trip.id}><MyTripCard trip={trip} kind={kind} close={() => close(trip)} makeGroup={makeGroup && (() => makeGroup(trip))} trainTools={trainTools} shareTools={shareTools} /></li>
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
  useReloadWhenGuestTripsMove(retry)

  const closeTrip = async (trip: Trip) => {
    await api(`/trips/${trip.id}/close`, { method: 'POST' })
    setData(data!.map((t) => (t.id === trip.id ? { ...t, status: 'CLOSED' } : t)))
  }
  const makeGroup = async (trip: Trip) => {
    await api(`/trips/${trip.id}/group`, { method: 'POST' })
    setData(data!.map((t) => (t.id === trip.id ? { ...t, group: { memberCount: 1, pendingCount: 0 } } : t)))
  }
  const setSharing = (trip: Trip, sharing: boolean) => setData(data!.map((t) => (t.id === trip.id ? { ...t, sharing } : t)))
  const shareTools: ShareTools = {
    share: async (trip) => {
      await shareTripOnWhatsApp(trip)
      setSharing(trip, true)
    },
    stop: async (trip) => {
      await api(`/trips/${trip.id}/share`, { method: 'DELETE' })
      setSharing(trip, false)
    },
  }
  // Off (or unknown, if the check cannot be loaded): no add or update form, but a saved train can still be removed.
  const trainCheck = useApiData<{ enabled: boolean }>('/trips/train-check').data
  const setTrain = (trip: Trip, train: TripTrain | null) => setData(data!.map((t) => (t.id === trip.id ? { ...t, train } : t)))
  const trainTools: TrainTools = {
    enabled: !!trainCheck?.enabled,
    save: async (trip, pnr) => setTrain(trip, (await api<Trip>(`/trips/${trip.id}/train`, { method: 'PUT', body: { pnr } })).train ?? null),
    remove: async (trip) => {
      await api(`/trips/${trip.id}/train`, { method: 'DELETE' })
      setTrain(trip, null)
    },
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
      {data && data.length > 0 && <TripList trips={data} kind="account" close={closeTrip} makeGroup={makeGroup} trainTools={trainTools} shareTools={shareTools} />}
    </Page>
  )
}

export default function MyTrips() {
  return useAuth().user ? <AccountMyTrips /> : <GuestMyTrips />
}
