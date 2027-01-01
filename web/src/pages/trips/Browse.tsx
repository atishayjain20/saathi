import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type City, type DeckItem, type DeckPage, type LikeIntent, type PublicBrowsePage } from '../../api'
import { useAuth } from '../../auth'
import CityPicker, { useCityByName } from '../../CityPicker'
import { AlertIcon, EmptyState, LoadFailed, Loading } from '../../components'
import { addDays, daysBetween, formatTripDates, todayIST } from '../../dates'
import { MODE_LABEL } from '../../labels'
import { DeckRow, SafetyDialogs, type Action, type SafetyDialog } from './SwipeCard'

export const TOO_MANY = 'Too many requests. Try again in a minute.'
const browseErrors = (error: unknown) => (error instanceof ApiError && error.status === 429 ? [TOO_MANY] : errorMessages(error))

/** The query both endpoints take: the city, and the dates only when both are filled. */
const queryFor = (city: City, from: string, until: string) => new URLSearchParams({ destCityId: String(city.id), ...(from && until && { dateFrom: from, dateTo: until }) }).toString()

function dateProblem(from: string, until: string) {
  if (!from !== !until) return 'Enter both dates, or leave both empty.'
  if (from && until && daysBetween(from, until) < 0) return 'The end date cannot be before the start date.'
  return null
}

/** What the new-trip form needs to send the like (or the request to join) once the person's own trip is saved. */
export const likeIntentOf = (item: DeckItem): LikeIntent => ({
  tripId: item.id,
  name: item.owner.name?.split(' ')[0] ?? 'this traveller',
  ownerGender: item.owner.gender,
  destCity: item.destCity,
  dateFrom: item.dateFrom,
  dateTo: item.dateTo,
  dateFlex: item.dateFlex,
  group: !!item.group,
})

/** A member's list: full rows, 20 at a time. Skip hides a row for this visit only. Like carries the trip to the new-trip form. */
function MemberResults({ query, city, dated }: { query: string; city: City; dated: boolean }) {
  const navigate = useNavigate()
  const [items, setItems] = useState<DeckItem[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hidden, setHidden] = useState<string[]>([])
  const [dialog, setDialog] = useState<SafetyDialog>(null)
  /** The last row the server sent. Blocking or skipping rows must not move it. */
  const cursor = useRef<string | undefined>(undefined)

  useEffect(() => {
    let stale = false
    api<DeckPage>(`/trips/browse?${query}`)
      .then((page) => {
        if (stale) return
        cursor.current = page.items.at(-1)?.id
        setItems(page.items)
        setHasMore(page.hasMore)
      })
      .catch((e) => !stale && setError(browseErrors(e)))
    return () => {
      stale = true
    }
  }, [query, attempt])

  async function showMore() {
    setLoadingMore(true)
    setError(null)
    try {
      const page = await api<DeckPage>(`/trips/browse?${query}&after=${cursor.current}`)
      cursor.current = page.items.at(-1)?.id ?? cursor.current
      setItems((now) => [...now!, ...page.items.filter((item) => !now!.some((held) => held.id === item.id))])
      setHasMore(page.hasMore && page.items.length > 0)
    } catch (e) {
      setError(browseErrors(e))
    } finally {
      setLoadingMore(false)
    }
  }

  function swipe(item: DeckItem, action: Action) {
    if (action === 'PASS') return setHidden((now) => [...now, item.id])
    navigate('/trips/new', { state: { like: likeIntentOf(item) } })
  }

  if (!items) return error ? <LoadFailed messages={error} onRetry={() => (setError(null), setAttempt((n) => n + 1))} /> : <Loading rows={3} className="h-28" />
  const shown = items.filter((item) => !hidden.includes(item.id))
  return (
    <div>
      {shown.length > 0 && (
        <ul aria-label="Travellers">
          {shown.map((item) => (
            <DeckRow
              key={item.id}
              item={item}
              myDestination={city.name}
              disabled={false}
              onSwipe={(action) => swipe(item, action)}
              onReport={() => setDialog({ kind: 'report', owner: item.owner })}
              onBlock={() => setDialog({ kind: 'block', owner: item.owner })}
            />
          ))}
        </ul>
      )}
      {shown.length === 0 && !hasMore && (
        <EmptyState city={city.name} title={`No one is going to ${city.name}${dated ? ' on those dates' : ''} yet`}>
          <p>Post your trip, and travellers going the same way can find you.</p>
        </EmptyState>
      )}
      {error && (
        <div role="alert" className="mt-3">
          {error.map((message) => <p key={message} className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
        </div>
      )}
      {hasMore && <button type="button" className="btn-secondary mt-3 w-full" disabled={loadingMore} onClick={showMore}>{loadingMore ? 'Loading…' : 'Show more'}</button>}
      <SafetyDialogs dialog={dialog} onClose={() => setDialog(null)} onBlocked={(owner) => setItems((now) => now && now.filter((item) => item.owner.id !== owner.id))} />
    </div>
  )
}

/** What a visitor who is not logged in sees: plain rows with no photo. Like leads to login, and the login brings them back here. */
function GuestResults({ query, city, dated }: { query: string; city: City; dated: boolean }) {
  const location = useLocation()
  const [page, setPage] = useState<PublicBrowsePage | null>(null)
  const [error, setError] = useState<string[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const toLogin = { to: '/login', state: { from: location.pathname + location.search } }

  useEffect(() => {
    let stale = false
    api<PublicBrowsePage>(`/trips/browse/public?${query}`)
      .then((result) => !stale && setPage(result))
      .catch((e) => !stale && setError(browseErrors(e)))
    return () => {
      stale = true
    }
  }, [query, attempt])

  if (!page) return error ? <LoadFailed messages={error} onRetry={() => (setError(null), setAttempt((n) => n + 1))} /> : <Loading rows={3} className="h-28" />
  return (
    <div>
      <p className="text-sm text-muted">Limited view. Log in to see photos and more trips.</p>
      {page.items.length > 0 ? (
        <ul aria-label="Trips">
          {page.items.map((item, index) => {
            const { firstName, age } = item.owner
            return (
              <li key={index} className="border-b border-line py-4 last:border-b-0">
                <h3 className="text-[1.0625rem] leading-snug font-bold">{age === null ? firstName : `${firstName}, ${age}`}</h3>
                <p className="mt-1 font-semibold">{item.destCity.name}, {item.destCity.state}</p>
                <p className="text-sm text-muted">{formatTripDates(item)}, {MODE_LABEL[item.mode]}</p>
                <Link {...toLogin} aria-label={`Like ${firstName}`} className="btn btn-sm mt-3">Like</Link>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="mt-3">
          <EmptyState city={city.name} title={`No one is going to ${city.name}${dated ? ' on those dates' : ''} yet`}>
            <p>Post your trip, and travellers going the same way can find you.</p>
          </EmptyState>
        </div>
      )}
      {page.hasMore && <Link {...toLogin} className="btn-secondary mt-3 w-full">Log in to see more</Link>}
    </div>
  )
}

/** See who is going to a city, with or without a trip of your own. The filter lives in the address (?to=Name&from=&until=) so it survives the login round trip. */
export default function Browse() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? ''
  const until = params.get('until') ?? ''
  // The city arrives as a name in the address; after that, the picker owns it.
  const [initialTo] = useState(() => params.get('to'))
  const seeded = useCityByName(initialTo)
  const [picked, setPicked] = useState<City | null | undefined>(undefined)
  const city = picked === undefined ? seeded : picked
  const today = todayIST()
  const problem = dateProblem(from, until)

  function change(next: Record<string, string>) {
    const updated = new URLSearchParams(params)
    for (const [key, value] of Object.entries(next)) {
      if (value) updated.set(key, value)
      else updated.delete(key)
    }
    setParams(updated, { replace: true })
  }

  const query = city && !problem ? queryFor(city, from, until) : null
  const Results = user ? MemberResults : GuestResults
  return (
    <section aria-labelledby="browse-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="browse-heading" className="text-xl font-bold">See who's going</h2>
        <Link to={city ? `/trips/new?to=${encodeURIComponent(city.name)}` : '/trips/new'} className="btn-secondary btn-sm shrink-0">Post a trip</Link>
      </div>
      <div>
        <label htmlFor="browse-to" className="label">Going to</label>
        <CityPicker key={seeded?.id ?? 0} id="browse-to" value={city} onChange={(next) => (setPicked(next), change({ to: next?.name ?? '' }))} />
        {!city && <p className="hint">Pick a city to see who is going.</p>}
      </div>
      <div className="grid grid-cols-2 gap-3 max-[359px]:grid-cols-1">
        <div>
          <label htmlFor="browse-from" className="label">From (optional)</label>
          <input id="browse-from" className="field" type="date" min={today} max={addDays(today, 365)} value={from} onChange={(e) => change({ from: e.target.value })} aria-describedby={problem ? 'browse-dates-error' : undefined} aria-invalid={!!problem || undefined} />
        </div>
        <div>
          <label htmlFor="browse-until" className="label">To (optional)</label>
          <input id="browse-until" className="field" type="date" min={from || today} max={addDays(today, 365)} value={until} onChange={(e) => change({ until: e.target.value })} aria-describedby={problem ? 'browse-dates-error' : undefined} aria-invalid={!!problem || undefined} />
        </div>
      </div>
      {problem && <p id="browse-dates-error" className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{problem}</p>}
      {query && city && <Results key={`${user?.id ?? 'guest'}:${query}`} query={query} city={city} dated={!!(from && until)} />}
    </section>
  )
}

/** The /browse page: Browse under a heading of its own. */
export function BrowsePage() {
  return (
    <div className="space-y-4">
      <h1 className="h1">Browse trips</h1>
      <Browse />
    </div>
  )
}
