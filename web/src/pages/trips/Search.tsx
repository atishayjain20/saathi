import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type DeckItem, type DeckPage, type SwipeResult, type Trip } from '../../api'
import { useAuth } from '../../auth'
import { AlertIcon, Avatar, CloseButton, Dialog, EmptyState, LoadFailed, Loading, nameOrFallback } from '../../components'
import { formatDate, formatTripDates, isOpenTrip } from '../../dates'
import { useApiData } from '../../useApiData'
import Browse from './Browse'
import { DeckCard, DeckRow, Photo, SafetyDialogs, SwipeButtons, type Action, type SafetyDialog } from './SwipeCard'

/** Ask for the next page when this few cards are left. */
const LOW_WATER = 3
const FLY_OFF_MS = 200
const TIP_KEY = 'saathi.deckTipSeen'
const NO_LONGER_AVAILABLE = 'That traveller is no longer available.'
const GROUP_NO_LONGER_AVAILABLE = 'That group is no longer available.'
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Shown once on this page after NewTrip posted a trip and tried to send the like that started it (router state `notice`). */
export interface PostNotice {
  message: string
  link?: { to: string; label: string }
}

interface Problem {
  messages: string[]
  verify?: boolean
}

/** `sameTrain` is the number of my train when only travellers on it are wanted. */
function Deck({ tripId, destination, view, sameTrain }: { tripId: string; destination: string; view: 'cards' | 'list'; sameTrain?: string }) {
  const [items, setItems] = useState<DeckItem[]>([])
  const [hasMore, setHasMore] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string[] | null>(null)
  /** Skips made in this visit that Undo can still bring back. */
  const [skips, setSkips] = useState(0)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState<{ id: string; action: Action } | null>(null)
  /** Goes up each time a card or row goes away, so focus can move on. */
  const [focusTick, setFocusTick] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [problem, setProblem] = useState<Problem | null>(null)
  /** Shown after a join request, which (unlike a like) the person should see was sent. */
  const [notice, setNotice] = useState<string | null>(null)
  const { user } = useAuth()
  const [match, setMatch] = useState<{ name: string; photoUrl: string | null; requestId: string; line: string } | null>(null)
  const [tipSeen, setTipSeen] = useState(() => localStorage.getItem(TIP_KEY) === 'yes')
  const [dialog, setDialog] = useState<SafetyDialog>(null)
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
      const query = new URLSearchParams({ ...(sameTrain && { sameTrain: 'true' }), ...(cursor.current && { after: cursor.current }) }).toString()
      const page = await api<DeckPage>(`/trips/${tripId}/deck${query && `?${query}`}`)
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
    // On a group card "like" means asking to join: the host decides, so there is no match yet.
    const join = action === 'LIKE' && !!item.group
    setBusy(true)
    setProblem(null)
    setNotice(null)
    if (flyOff) setLeaving({ id: item.id, action })
    try {
      const [result] = await Promise.all([
        join
          ? api<{ status: 'PENDING' }>(`/trips/${tripId}/join-requests`, { method: 'POST', body: { targetTripId: item.id } })
          : api<SwipeResult>(`/trips/${tripId}/swipes`, { method: 'POST', body: { targetTripId: item.id, action } }),
        flyOff && new Promise((resolve) => setTimeout(resolve, FLY_OFF_MS)),
      ])
      remove((held) => held.id !== item.id)
      if (action === 'PASS') setSkips((n) => n + 1)
      if (join) {
        setNotice(`Request sent. ${name} will decide.`)
      } else if ('matched' in result && result.matched) {
        setMatch({ name, photoUrl: item.owner.photoUrl, requestId: result.requestId, line: `${item.sourceCity.name} → ${item.destCity.name}, ${formatTripDates(item)}` })
        setAnnouncement(`It's a match with ${name}`)
      } else {
        setAnnouncement(`${action === 'LIKE' ? 'Liked' : 'Skipped'} ${name}`)
      }
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0
      if (status === 404 || status === 409) {
        remove((held) => held.id !== item.id)
        setProblem({ messages: [join ? GROUP_NO_LONGER_AVAILABLE : NO_LONGER_AVAILABLE] })
      } else if (status === 403 && action === 'LIKE') {
        setProblem({ messages: [join ? 'Verify your ID to ask to join' : 'Verify your ID to like travellers'], verify: true })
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
    setNotice(null)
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
    <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={undo}>Undo skip</button>
  )
  const undoRound = skips > 0 && (
    <button type="button" aria-label="Undo skip" disabled={busy} onClick={undo} className="inline-flex size-11 items-center justify-center rounded-full border border-line-strong bg-surface text-ink shadow-fab motion-safe:transition-transform duration-100 motion-safe:active:scale-95 disabled:cursor-not-allowed disabled:opacity-50">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></svg>
    </button>
  )
  const top = items[0]

  let body
  if (items.length > 0) {
    body =
      view === 'cards' ? (
        <div className="mx-auto max-w-sm">
          <div className="relative">
            {items[1] && (
              // The next card, only previewed: loading its photo now makes the swap instant.
              <div aria-hidden="true" inert className="absolute inset-0 translate-y-3 scale-95 overflow-hidden rounded-3xl bg-surface-muted shadow-card">
                <Photo item={items[1]} />
              </div>
            )}
            <DeckCard key={top.id} item={top} myDestination={destination} tip={tipSeen ? null : (
              <div role="note" className="flex items-center gap-3 rounded-2xl bg-ink p-3 pl-4 text-sm font-medium text-canvas shadow-card">
                  <p className="grow">Swipe right to like, left to skip. Or use the buttons.</p>
                  <CloseButton label="Close tip" onClick={() => (localStorage.setItem(TIP_KEY, 'yes'), setTipSeen(true))} />
                </div>
            )} leaving={leaving?.id === top.id ? leaving.action : null} disabled={busy} {...handlers(top)} />
          </div>
          {/* Sticky, so Skip and Like stay on screen however tall the card is. */}
          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 mt-3 flex min-h-20 items-center justify-center gap-5 bg-linear-to-t from-canvas via-canvas to-transparent py-2 md:bottom-0">
            <SwipeButtons name={nameOrFallback(top.owner.name)} group={top.group} disabled={busy} onSwipe={(action) => swipe(top, action)} />
            {undoRound}
          </div>
        </div>
      ) : (
        <>
          <ul aria-label="Travellers" className="space-y-4">
            {items.map((item) => <DeckRow key={item.id} item={item} myDestination={destination} disabled={busy} {...handlers(item)} />)}
          </ul>
          {undoButton && <div className="mt-3">{undoButton}</div>}
        </>
      )
  } else if (loadError) {
    body = <LoadFailed messages={loadError} onRetry={() => setLoadError(null)} />
  } else if (!loaded || hasMore) {
    body = <Loading rows={1} className="h-96" />
  } else {
    body = (
      <div tabIndex={-1} data-deck-item>
        <EmptyState city={destination} title={sameTrain ? `Nobody else on train ${sameTrain} yet` : 'No more travellers for this trip right now'} action={undoButton}>
          <p>Check back later, as new trips are posted.</p>
        </EmptyState>
      </div>
    )
  }

  return (
    <div ref={area}>
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      {problem && (
        <div role="alert" className="error mt-3 rounded-2xl bg-warn-soft p-3 text-ink">
          {problem.messages.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
          {problem.verify && <Link to="/verify" className="inline-flex min-h-11 items-center font-bold text-link underline">Verify now</Link>}
        </div>
      )}
      {notice && <p role="status" className="mt-3 rounded-2xl bg-primary-soft p-3 font-medium">{notice}</p>}
      <div className="mt-3">{body}</div>
      {match && (
        <Dialog title="It's a match!" variant="celebrate" onClose={() => setMatch(null)}>
          <div className="flex justify-center -space-x-4 motion-safe:animate-pop">
            <Avatar url={user!.photoUrl} name={user!.name} className="size-30 ring-4 ring-white" />
            <Avatar url={match.photoUrl} name={match.name} className="size-30 ring-4 ring-white" />
          </div>
          <p className="mt-5 text-lg">You and {match.name} both liked each other's trips. You can chat now.</p>
          <p className="mt-1 font-bold">{match.line}</p>
          <div className="mt-8 flex flex-col gap-2">
            <Link to={`/chat/${match.requestId}`} className="btn bg-[#17211f] text-white hover:bg-black">Start chatting</Link>
            <button type="button" className="inline-flex min-h-13 items-center justify-center rounded-full px-5 font-bold underline underline-offset-4 hover:bg-black/10" onClick={() => setMatch(null)}>Keep swiping</button>
          </div>
        </Dialog>
      )}
      <SafetyDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        onBlocked={(owner) => {
          remove((held) => held.owner.id !== owner.id)
          setAnnouncement(`Blocked ${nameOrFallback(owner.name)}`)
        }}
      />
    </div>
  )
}

export default function Search() {
  const { data, error, loading, retry } = useApiData<Trip[]>('/trips/mine')
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<'cards' | 'list'>('cards')
  /** The trip whose "Same train only" is on; changing trip turns it off. */
  const [sameTrainTrip, setSameTrainTrip] = useState<string | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const [notice] = useState(() => (location.state as { notice?: PostNotice } | null)?.notice ?? null)
  // Once it is on screen, take it out of the history entry, so a reload or Back does not show it again.
  useEffect(() => {
    if (notice && location.state) navigate(location, { replace: true, state: null })
  }, [notice, location, navigate])

  let content
  if (loading) {
    content = <Loading rows={1} className="h-96" />
  } else if (error) {
    content = <LoadFailed messages={error} onRetry={retry} />
  } else {
    const open = data!.filter(isOpenTrip)
    // A group trip has no deck (people ask to join it), so a solo trip is the better first choice.
    const current = open.find((trip) => trip.id === params.get('trip')) ?? open.find((trip) => !trip.group) ?? open[0]
    const sameTrain = current?.train && sameTrainTrip === current.id ? current.train.number : undefined
    content = current ? (
      <>
        <div className="flex items-center gap-2">
          <div className="min-w-0 grow">
            <label htmlFor="trip" className="sr-only">Your trip</label>
            <select id="trip" className="field min-h-12 rounded-full px-3 text-sm font-semibold" value={current.id} onChange={(event) => setParams({ trip: event.target.value }, { replace: true })}>
              {open.map((trip) => (
                <option key={trip.id} value={trip.id}>{trip.sourceCity.name} → {trip.destCity.name}, {trip.dateFlex === 'FIXED' ? formatDate(trip.dateFrom).replace(/ \d{4}$/, '') : formatTripDates(trip)}</option>
              ))}
            </select>
          </div>
          {!current.group && (
            <div role="group" aria-label="View" className="flex rounded-full bg-surface-muted p-1">
              {(['cards', 'list'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                  className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm font-bold ${view === value ? 'bg-primary text-on-primary' : 'text-ink'}`}
                >
                  {value === 'cards' ? 'Cards' : 'List'}
                </button>
              ))}
            </div>
          )}
        </div>
        {current.train && !current.group && (
          <button
            type="button"
            aria-pressed={!!sameTrain}
            onClick={() => setSameTrainTrip(sameTrain ? null : current.id)}
            className={`mt-3 inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-bold ${sameTrain ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink'}`}
          >
            Same train only
          </button>
        )}
        {current.group ? (
          <div className="mt-3">
            <EmptyState
              city={current.destCity.name}
              title="Your group trip has no deck"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Link to={`/groups/${current.id}`} className="btn">Open group</Link>
                  <Link to="/trips/new" className="btn-secondary">Post a solo trip</Link>
                </div>
              }
            >
              <p>People ask to join your group, and you approve each one. To meet travellers one to one, post a solo trip.</p>
            </EmptyState>
          </div>
        ) : (
          <Deck key={`${current.id}${sameTrain ? '-train' : ''}`} tripId={current.id} destination={current.destCity.name} view={view} sameTrain={sameTrain} />
        )}
      </>
    ) : (
      <Browse />
    )
  }

  return (
    <div>
      <h1 className="sr-only">Find travellers</h1>
      {notice && (
        <div role="status" className="mb-3 rounded-2xl bg-primary-soft p-3 font-medium">
          <p>{notice.message}</p>
          {notice.link && <Link to={notice.link.to} className="inline-flex min-h-11 items-center font-bold text-link underline">{notice.link.label}</Link>}
        </div>
      )}
      <div>{content}</div>
    </div>
  )
}
