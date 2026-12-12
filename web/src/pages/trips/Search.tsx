import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type DeckItem, type DeckPage, type SwipeResult, type Trip } from '../../api'
import { ConfirmDialog, Dialog, LoadFailed, nameOrFallback } from '../../components'
import { formatDate, isOpenTrip } from '../../dates'
import ReportDialog from '../../ReportDialog'
import { useApiData } from '../../useApiData'
import { DeckCard, DeckRow, SwipeButtons, type Action } from './SwipeCard'

/** Ask for the next page when this few cards are left. */
const LOW_WATER = 3
const FLY_OFF_MS = 200
const NO_LONGER_AVAILABLE = 'That traveller is no longer available.'
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

interface Problem {
  messages: string[]
  verify?: boolean
}

function Deck({ tripId }: { tripId: string }) {
  const [items, setItems] = useState<DeckItem[]>([])
  const [hasMore, setHasMore] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string[] | null>(null)
  const [view, setView] = useState<'cards' | 'list'>('cards')
  /** Skips made in this visit that Undo can still bring back. */
  const [skips, setSkips] = useState(0)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState<{ id: string; action: Action } | null>(null)
  /** Goes up each time a card or row goes away, so focus can move on. */
  const [focusTick, setFocusTick] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [match, setMatch] = useState<{ name: string; requestId: string } | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'report' | 'block'; owner: DeckItem['owner'] } | null>(null)
  const cursor = useRef<string | undefined>(undefined)
  const fetching = useRef(false)
  const mounted = useRef(false)
  const area = useRef<HTMLDivElement>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function loadMore() {
    if (fetching.current) return
    fetching.current = true
    try {
      const page = await api<DeckPage>(`/trips/${tripId}/deck${cursor.current ? `?after=${cursor.current}` : ''}`)
      if (!mounted.current) return
      cursor.current = page.items.at(-1)?.id
      setItems((now) => [...now, ...page.items.filter((item) => !now.some((held) => held.id === item.id))])
      setHasMore(page.hasMore && page.items.length > 0)
      setLoaded(true)
    } catch (error) {
      if (mounted.current) setLoadError(errorMessages(error))
    } finally {
      fetching.current = false
    }
  }

  useEffect(() => {
    if (!loadError && (!loaded || (hasMore && items.length <= LOW_WATER))) void loadMore()
  })

  // After a card or row goes away (or the match screen closes), focus moves to the next one, or to the "no more" message.
  useEffect(() => {
    if (focusTick === 0 || match || busy) return
    area.current?.querySelector<HTMLElement>('[data-deck-item]')?.focus()
  }, [focusTick, match, busy])

  function remove(keep: (item: DeckItem) => boolean) {
    setItems((now) => now.filter(keep))
    setFocusTick((n) => n + 1)
  }

  async function swipe(item: DeckItem, action: Action) {
    const name = nameOrFallback(item.owner.name)
    const flyOff = view === 'cards' && !reducedMotion()
    setBusy(true)
    setProblem(null)
    if (flyOff) setLeaving({ id: item.id, action })
    try {
      const [result] = await Promise.all([
        api<SwipeResult>(`/trips/${tripId}/swipes`, { method: 'POST', body: { targetTripId: item.id, action } }),
        flyOff && new Promise((resolve) => setTimeout(resolve, FLY_OFF_MS)),
      ])
      remove((held) => held.id !== item.id)
      if (action === 'PASS') setSkips((n) => n + 1)
      if (result.matched) {
        setMatch({ name, requestId: result.requestId })
        setAnnouncement(`It's a match with ${name}`)
      } else {
        setAnnouncement(`${action === 'LIKE' ? 'Liked' : 'Skipped'} ${name}`)
      }
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0
      if (status === 404 || status === 409) {
        remove((held) => held.id !== item.id)
        setProblem({ messages: [NO_LONGER_AVAILABLE] })
      } else if (status === 403 && action === 'LIKE') {
        setProblem({ messages: ['Verify your ID to like travellers'], verify: true })
      } else if (status === 429) {
        setProblem({ messages: errorMessages(error).map((message) => `${message}. Try again tomorrow.`) })
      } else {
        setProblem({ messages: errorMessages(error) })
      }
    } finally {
      setLeaving(null)
      setBusy(false)
    }
  }

  async function undo() {
    setBusy(true)
    setProblem(null)
    try {
      const { item } = await api<{ item: DeckItem | null }>(`/trips/${tripId}/swipes/undo`, { method: 'POST' })
      setSkips((n) => n - 1)
      if (item) {
        setItems((now) => [item, ...now.filter((held) => held.id !== item.id)])
        setAnnouncement(`Brought back ${nameOrFallback(item.owner.name)}`)
        setFocusTick((n) => n + 1)
      } else {
        setProblem({ messages: [NO_LONGER_AVAILABLE] })
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setSkips(0)
      setProblem({ messages: errorMessages(error) })
    } finally {
      setBusy(false)
    }
  }

  const handlers = (item: DeckItem) => ({
    onSwipe: (action: Action) => swipe(item, action),
    onReport: () => setDialog({ kind: 'report', owner: item.owner }),
    onBlock: () => setDialog({ kind: 'block', owner: item.owner }),
  })
  const undoButton = skips > 0 && (
    <button type="button" className="btn-secondary" disabled={busy} onClick={undo}>Undo skip</button>
  )
  const toggle = (value: 'cards' | 'list', label: string) => (
    <button
      type="button"
      aria-pressed={view === value}
      onClick={() => setView(value)}
      className={`inline-flex min-h-11 items-center rounded-lg border px-4 font-medium ${view === value ? 'border-teal-800 bg-teal-800 text-white' : 'border-stone-400 bg-white text-stone-900'}`}
    >
      {label}
    </button>
  )
  const top = items[0]

  let body
  if (items.length > 0) {
    body =
      view === 'cards' ? (
        <div className="mx-auto max-w-sm">
          <DeckCard key={top.id} item={top} leaving={leaving?.id === top.id ? leaving.action : null} disabled={busy} {...handlers(top)} />
          {/* Sticky, so Skip and Like stay on screen however tall the card is. */}
          <div className="sticky bottom-0 mt-2 flex items-center justify-center gap-4 bg-stone-50 py-3">
            <SwipeButtons name={nameOrFallback(top.owner.name)} disabled={busy} onSwipe={(action) => swipe(top, action)} />
            {undoButton}
          </div>
        </div>
      ) : (
        <>
          <ul aria-label="Travellers" className="space-y-4">
            {items.map((item) => <DeckRow key={item.id} item={item} disabled={busy} {...handlers(item)} />)}
          </ul>
          {undoButton && <div className="mt-3">{undoButton}</div>}
        </>
      )
  } else if (loadError) {
    body = <LoadFailed messages={loadError} onRetry={() => setLoadError(null)} />
  } else if (!loaded || hasMore) {
    body = <p role="status">Loading…</p>
  } else {
    body = (
      <div tabIndex={-1} data-deck-item className="card text-center">
        <p className="font-medium">No more travellers for this trip right now</p>
        <p className="mt-1">Check back later, as new trips are posted.</p>
        {undoButton && <div className="mt-3">{undoButton}</div>}
      </div>
    )
  }

  const blocking = dialog?.kind === 'block' ? dialog.owner : null
  return (
    <div ref={area}>
      <div role="group" aria-label="View" className="mt-3 flex gap-2">
        {toggle('cards', 'Cards')}
        {toggle('list', 'List')}
      </div>
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      {problem && (
        <div role="alert" className="error">
          {problem.messages.map((message) => <p key={message}>{message}</p>)}
          {problem.verify && <Link to="/verify" className="underline">Verify now</Link>}
        </div>
      )}
      <div className="mt-4">{body}</div>

      {match && (
        <Dialog title="It's a match!" onClose={() => setMatch(null)}>
          <p>You and {match.name} both liked each other's trips. You can chat now.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/chat/${match.requestId}`} className="btn">Start chatting</Link>
            <button type="button" className="btn-secondary" onClick={() => setMatch(null)}>Keep swiping</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'report' && <ReportDialog userId={dialog.owner.id} name={dialog.owner.name} onClose={() => setDialog(null)} />}
      {blocking && (
        <ConfirmDialog
          title={`Block ${nameOrFallback(blocking.name)}?`}
          confirmLabel="Yes, block"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api('/blocks', { method: 'POST', body: { userId: blocking.id } })
            remove((held) => held.owner.id !== blocking.id)
            setAnnouncement(`Blocked ${nameOrFallback(blocking.name)}`)
            setDialog(null)
          }}
        >
          <p>You and {nameOrFallback(blocking.name)} will not see each other's trips or messages. You can unblock in Settings.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export default function Search() {
  const { data, error, loading, retry } = useApiData<Trip[]>('/trips/mine')
  const [params, setParams] = useSearchParams()

  let content
  if (loading) {
    content = <p role="status">Loading…</p>
  } else if (error) {
    content = <LoadFailed messages={error} onRetry={retry} />
  } else {
    const open = data!.filter(isOpenTrip)
    const current = open.find((trip) => trip.id === params.get('trip')) ?? open[0]
    content = current ? (
      <>
        <label htmlFor="trip" className="label">Your trip</label>
        <select id="trip" className="field" value={current.id} onChange={(event) => setParams({ trip: event.target.value }, { replace: true })}>
          {open.map((trip) => (
            <option key={trip.id} value={trip.id}>{trip.sourceCity.name} → {trip.destCity.name}, {formatDate(trip.dateFrom)}</option>
          ))}
        </select>
        <Deck key={current.id} tripId={current.id} />
      </>
    ) : (
      <div className="card">
        <p className="font-medium">Post your trip to start matching</p>
        <p className="mt-1">Travellers are matched on trips: the same route and overlapping dates.</p>
        <Link to="/trips/new" className="btn mt-3">Post a trip</Link>
      </div>
    )
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Find travellers</h1>
      <div className="mt-4">{content}</div>
    </div>
  )
}
