import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, errorMessages, type City, type Gender, type LookingFor, type TripMode } from '../../api'
import { Avatar, Card, LoadFailed, Menu, nameOrFallback } from '../../components'
import { addDays, formatDateRange, todayIST } from '../../dates'
import { GENDER_LABEL, LOOKING_FOR, MODE_LABEL } from '../../labels'
import ReportDialog from '../../ReportDialog'
import { validateSearch } from '../../validation'
import SendRequestDialog from '../requests/SendRequestDialog'
import { emptyRoute, focusFirstInvalid, RouteFields, type Route } from './RouteFields'

interface Result {
  id: string
  sourceCity: City
  destCity: City
  dateFrom: string
  dateTo: string
  mode: TripMode
  lookingFor: LookingFor
  note: string | null
  owner: { id: string; name: string | null; age: number; gender: Gender; homeCity: City | null; languages: string[]; photoUrl: string | null; verified: boolean }
}
interface Page {
  items: Result[]
  page: number
  hasMore: boolean
}

// The search lives in the URL query so it survives a reload. City names are kept next to the ids
// so the form can show them again without another request.
const cityToParams = (prefix: string, city: City) => ({ [`${prefix}Id`]: String(city.id), [`${prefix}Name`]: city.name, [`${prefix}State`]: city.state })

function routeToParams(route: Route) {
  return new URLSearchParams({
    ...cityToParams('sourceCity', route.source!),
    ...cityToParams('destCity', route.dest!),
    dateFrom: route.dateFrom,
    dateTo: route.dateTo,
    lookingFor: route.lookingFor,
  })
}

function cityFromParams(params: URLSearchParams, prefix: string): City | null {
  const id = Number(params.get(`${prefix}Id`))
  const name = params.get(`${prefix}Name`)
  return id > 0 && name ? { id, name, state: params.get(`${prefix}State`) ?? '' } : null
}

function routeFromParams(params: URLSearchParams): Route | null {
  const source = cityFromParams(params, 'sourceCity')
  const dest = cityFromParams(params, 'destCity')
  const dateFrom = params.get('dateFrom')
  const dateTo = params.get('dateTo')
  const lookingFor = LOOKING_FOR.find((l) => l.value === params.get('lookingFor'))?.value
  return source && dest && dateFrom && dateTo && lookingFor ? { source, dest, dateFrom, dateTo, lookingFor } : null
}

const searchPath = (route: Route, page: number) =>
  `/trips/search?${new URLSearchParams({
    sourceCityId: String(route.source!.id),
    destCityId: String(route.dest!.id),
    dateFrom: route.dateFrom,
    dateTo: route.dateTo,
    lookingFor: route.lookingFor,
    page: String(page),
  })}`

function ResultCard({ trip }: { trip: Result }) {
  const [dialog, setDialog] = useState<'request' | 'report' | null>(null)
  const [sent, setSent] = useState(false)
  const sentNote = useRef<HTMLParagraphElement>(null)
  const name = nameOrFallback(trip.owner.name)

  // The Send request button disappears once sent, so focus moves to the confirmation instead of being lost.
  useEffect(() => {
    if (sent) sentNote.current?.focus()
  }, [sent])

  return (
    <Card title={name}>
      <div className="flex gap-3">
        <Avatar url={trip.owner.photoUrl} name={trip.owner.name} />
        <div className="grow">
          <h2 className="text-lg font-semibold">{name}</h2>
          {trip.owner.verified && <p className="inline-block rounded-full bg-teal-100 px-2 text-sm font-medium text-teal-900">Verified</p>}
          <p>{trip.owner.age}, {GENDER_LABEL[trip.owner.gender]}</p>
          {trip.owner.homeCity && <p>{trip.owner.homeCity.name}, {trip.owner.homeCity.state}</p>}
        </div>
        <Menu items={[{ label: 'Report', onSelect: () => setDialog('report') }]} />
      </div>
      {trip.owner.languages.length > 0 && <p className="mt-2">Speaks {trip.owner.languages.join(', ')}</p>}
      <p className="mt-2 font-medium">{trip.sourceCity.name} → {trip.destCity.name}</p>
      <p>{formatDateRange(trip.dateFrom, trip.dateTo)}, {MODE_LABEL[trip.mode]}</p>
      {trip.note && <p className="mt-1">{trip.note}</p>}
      {sent ? (
        <p ref={sentNote} tabIndex={-1} className="mt-3 font-medium text-teal-800">Request sent</p>
      ) : (
        <button type="button" className="btn mt-3 w-full" onClick={() => setDialog('request')}>Send request</button>
      )}
      {dialog === 'request' && (
        <SendRequestDialog tripId={trip.id} ownerName={trip.owner.name} onClose={() => setDialog(null)} onSent={() => { setSent(true); setDialog(null) }} />
      )}
      {dialog === 'report' && <ReportDialog userId={trip.owner.id} name={trip.owner.name} onClose={() => setDialog(null)} />}
    </Card>
  )
}

export default function Search() {
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.toString()
  const applied = routeFromParams(searchParams)
  const [route, setRoute] = useState(applied ?? emptyRoute)
  // Back/Forward changes the URL without touching the form, so refill the form whenever the query changes.
  const [formQuery, setFormQuery] = useState(query)
  if (formQuery !== query) {
    setFormQuery(query)
    setRoute(applied ?? emptyRoute)
  }
  const [submitted, setSubmitted] = useState(false)
  // `forQuery` says which search these results belong to; while it differs from the URL we are loading.
  const [results, setResults] = useState<(Page & { forQuery: string; error?: string[] }) | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string[]>([])

  useEffect(() => {
    const searched = routeFromParams(new URLSearchParams(query))
    if (!searched) return
    let stale = false
    api<Page>(searchPath(searched, 1))
      .then((page) => !stale && setResults({ ...page, forQuery: query }))
      .catch((error) => !stale && setResults({ items: [], page: 1, hasMore: false, forQuery: query, error: errorMessages(error) }))
    return () => {
      stale = true
    }
  }, [query, attempt])

  const problems = validateSearch({ sourceCityId: route.source?.id ?? null, destCityId: route.dest?.id ?? null, dateFrom: route.dateFrom, dateTo: route.dateTo })
  const errors = submitted ? problems : {}

  function search(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    if (Object.keys(problems).length > 0) {
      focusFirstInvalid(problems)
      return
    }
    setSearchParams(routeToParams(route))
  }

  async function loadMore() {
    const startedFor = query
    setLoadingMore(true)
    setMoreError([])
    try {
      const next = await api<Page>(searchPath(applied!, results!.page + 1))
      // If the search changed while this page was loading, the page belongs to the old search: drop it.
      setResults((now) => (now?.forQuery === startedFor ? { ...next, items: [...now.items, ...next.items], forQuery: startedFor } : now))
    } catch (error) {
      setMoreError(errorMessages(error))
    }
    setLoadingMore(false)
  }

  const current = applied && results?.forQuery === query ? results : null

  return (
    <div>
      <h1 className="text-2xl font-bold">Find travellers</h1>
      <form onSubmit={search} noValidate className="mt-4 space-y-5">
        <RouteFields route={route} onChange={setRoute} errors={errors} maxDate={addDays(todayIST(), 365)} />
        <button type="submit" className="btn w-full">Search</button>
      </form>

      {applied && (
        <section aria-label="Search results" className="mt-6">
          {!current && <p role="status">Searching…</p>}
          {current?.error && <LoadFailed messages={current.error} onRetry={() => { setResults(null); setAttempt((n) => n + 1) }} />}
          {current && !current.error && current.items.length === 0 && (
            <div className="card">
              <p>No travellers found for this route and these dates yet.</p>
              <p className="mt-1">Post your own trip so others going your way can find you.</p>
              <Link to="/trips/new" className="btn mt-3 w-full">Post a trip</Link>
            </div>
          )}
          {current && current.items.length > 0 && (
            <ul className="space-y-4">
              {current.items.map((trip) => (
                <li key={trip.id}>
                  <ResultCard trip={trip} />
                </li>
              ))}
            </ul>
          )}
          {moreError.length > 0 && <div role="alert" className="error mt-3">{moreError.map((message) => <p key={message}>{message}</p>)}</div>}
          {current?.hasMore && (
            <button type="button" className="btn-secondary mt-4 w-full" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </section>
      )}
    </div>
  )
}
