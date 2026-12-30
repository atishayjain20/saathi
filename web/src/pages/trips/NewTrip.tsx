import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type City, type Gender, type LikeIntent, type LookingFor, type SwipeResult, type TripMode } from '../../api'
import { useAuth } from '../../auth'
import { useCityByName } from '../../CityPicker'
import { AlertIcon } from '../../components'
import { addDays, addMonths, formatTripDates, isOpenTrip, todayIST } from '../../dates'
import { addGuestTrip, LIMIT_MESSAGE, loadGuestTrips, MAX_OPEN_TRIPS, tripBody } from '../../guestTrips'
import { LOOKING_FOR, TRIP_MODES } from '../../labels'
import { validateTrip } from '../../validation'
import { emptyRoute, focusFirstInvalid, RouteFields, type Route } from './RouteFields'
import type { PostNotice } from './Search'

const NOTE_MAX = 500
const VERIFY_NOTICE: PostNotice = { message: 'Trip posted. Verify your ID to like travellers', link: { to: '/verify', label: 'Verify now' } }

/** Whether a trip with this "Looking for" choice can be matched with someone of this gender (the server's two-way gender rule, from the poster's side). */
const admits = (lookingFor: LookingFor, gender: Gender) => lookingFor === 'ANY' || (lookingFor === 'WOMEN' ? gender === 'FEMALE' : gender === 'MALE')

/**
 * The starting route when Browse sent a like: that destination and its dates. Looking for keeps the person's usual default
 * (Women only for a woman) when it still admits the liked trip's owner; otherwise, and for a group, it is Anyone, so the default cannot hide the trip.
 * A flexible trip becomes "Anytime between", and a start in the past becomes today, so the dates pass the form's checks.
 */
function routeFor(like: LikeIntent, today: string, usual: LookingFor): Route {
  const start = like.dateFrom.slice(0, 10)
  return { ...emptyRoute, dest: like.destCity, dateFlex: like.dateFlex === 'FIXED' ? 'FIXED' : 'ANYTIME', dateFrom: start < today ? today : start, dateTo: like.dateTo.slice(0, 10), lookingFor: !like.group && admits(usual, like.ownerGender) ? usual : 'ANY' }
}

/** Sends the like (or the request to join a group) from the trip just saved. Never throws: the trip stays whatever happens, and the answer is the message to show. */
async function sendLike(newTripId: string, like: LikeIntent, verified: boolean): Promise<PostNotice> {
  if (!verified) return VERIFY_NOTICE
  try {
    if (like.group) {
      await api(`/trips/${newTripId}/join-requests`, { method: 'POST', body: { targetTripId: like.tripId } })
      return { message: `Trip posted. You asked to join ${like.name}'s group. ${like.name} will decide.` }
    }
    const result = await api<SwipeResult>(`/trips/${newTripId}/swipes`, { method: 'POST', body: { targetTripId: like.tripId, action: 'LIKE' } })
    const liked = `Trip posted. You liked ${like.name}'s trip.`
    return 'matched' in result && result.matched ? { message: `${liked} It's a match`, link: { to: '/requests', label: 'Open Chats' } } : { message: liked }
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 0
    if (status === 403) return VERIFY_NOTICE
    if (like.group && status === 429) return { message: 'Trip posted, but you have asked to join too many groups today. Try again tomorrow.' }
    if (like.group && status === 409) return { message: `Trip posted, but ${like.name}'s group is full, so the request was not sent.` }
    if (status === 404 || status === 409) return { message: `Trip posted, but ${like.name}'s trip no longer matches it, so the like was not sent.` }
    if (status === 429) return { message: 'Trip posted, but you have liked too many trips today. Try again tomorrow.' }
    return { message: `Trip posted, but the like didn't go through; find ${like.name} in this trip's list.` }
  }
}

export default function NewTrip() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const params = useSearchParams()[0]
  // Set by Browse when the person tapped Like. A guest cannot like, so it is ignored for them.
  const likeState = (useLocation().state as { like?: LikeIntent } | null)?.like
  const like = user ? likeState : undefined
  // Women only is the starting choice for a woman, or for a guest who followed a ?for=women link; she can change it. Never preselected for a signed-in man.
  const womenFirst = user ? user.gender === 'FEMALE' : params.get('for') === 'women'
  const [route, setRoute] = useState<Route>(() => (like ? routeFor(like, todayIST(), womenFirst ? 'WOMEN' : 'ANY') : { ...emptyRoute, lookingFor: womenFirst ? 'WOMEN' : 'ANY' }))
  const [mode, setMode] = useState<TripMode>('BUS')
  const [note, setNote] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  /** Counts up when a destination arrives from the link, so the city field redraws with its name. */
  const [prefilled, setPrefilled] = useState(0)

  // A destination picked on the landing page or Home arrives as ?to=Name. Setting state while rendering is React's way to adopt a value that arrives later.
  const wantedCity = useCityByName(params.get('to'))
  const [adopted, setAdopted] = useState<City | null>(null)
  if (wantedCity && wantedCity !== adopted) {
    setAdopted(wantedCity)
    setRoute((now) => (now.dest ? now : { ...now, dest: wantedCity }))
    setPrefilled((n) => n + 1)
  }

  const today = todayIST()
  // Any weekend sends today until the end of the window (today plus 1 to 3 months, never over 92 days); the other types send the typed dates.
  const dates = route.dateFlex === 'WEEKENDS'
    ? { dateFrom: today, dateTo: addMonths(today, route.weekendMonths) }
    : { dateFrom: route.dateFrom, dateTo: route.dateTo }
  const problems = validateTrip({ sourceCityId: route.source?.id ?? null, destCityId: route.dest?.id ?? null, ...dates, dateFlex: route.dateFlex }, today)
  // Problems show after the first submit and then stay current as the user fixes them.
  const errors = submitted ? problems : {}

  async function post(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    setFormErrors([])
    if (Object.keys(problems).length > 0) {
      focusFirstInvalid(problems)
      return
    }
    setBusy(true)
    try {
      const trip = { sourceCity: route.source!, destCity: route.dest!, ...dates, dateFlex: route.dateFlex, includeNearby: route.includeNearby, mode, lookingFor: route.lookingFor, note: note.trim() || null }
      if (user) {
        const saved = await api<{ id: string }>('/trips', { method: 'POST', body: tripBody(trip) })
        if (like) {
          const notice = await sendLike(saved.id, like, user.verificationStatus === 'APPROVED')
          navigate(`/search?trip=${saved.id}`, { state: { notice } })
          return
        }
      } else {
        // A guest's trip stays on this device until they log in (docs/guest-mode-plan.md).
        if (loadGuestTrips().filter(isOpenTrip).length >= MAX_OPEN_TRIPS) throw new ApiError(409, [LIMIT_MESSAGE])
        addGuestTrip(trip)
      }
      navigate('/trips')
    } catch (error) {
      setFormErrors(error instanceof ApiError && error.status === 409 ? [LIMIT_MESSAGE] : errorMessages(error))
      setBusy(false)
    }
  }

  const summary = route.source && route.dest && dates.dateFrom && dates.dateTo && !problems.dateFrom && !problems.dateTo ? `${route.source.name} → ${route.dest.name}, ${formatTripDates({ ...dates, dateFlex: route.dateFlex })}` : null
  return (
    <div>
      <h1 className="h1">Post a trip</h1>
      <p className="mt-1 text-muted">Travellers going the same way on the same dates can find you.</p>
      {!user && <p className="mt-1 text-sm font-medium">Saved on this phone. Log in later to find travellers.</p>}
      {like && (
        <p role="status" className="mt-3 rounded-2xl bg-primary-soft p-3 font-medium">
          {user!.verificationStatus !== 'APPROVED'
            ? "Your ID isn't verified, so we can't send this like. Your trip will still be posted."
            : like.group
              ? `After you post, we send your request to join ${like.name}'s group.`
              : `After you post, we send your like to ${like.name}'s trip.`}
        </p>
      )}
      <form onSubmit={post} noValidate className="mt-6 space-y-8">
        <RouteFields key={prefilled} route={route} onChange={setRoute} errors={errors} minDate={today} maxDate={addDays(today, 365)} />
        <section aria-labelledby="details-heading" className="space-y-5 border-t border-line pt-6">
          <h2 id="details-heading" className="text-xl font-bold">Trip details</h2>
          <fieldset>
            <legend className="label">Travel mode</legend>
            <div className="flex flex-wrap gap-2">
              {TRIP_MODES.map(({ value, label }) => (
                <label key={value} className="choice">
                  <input type="radio" name="mode" value={value} className="sr-only" checked={mode === value} onChange={() => setMode(value)} />
                  {mode === value && <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>}
                  {label}
                </label>
              ))}
            </div>
            {mode === 'TRAIN' && <p className="hint">Have a train ticket? After you post, add your train ticket on My trips to find travellers on your train.</p>}
          </fieldset>
          <div>
            <label htmlFor="lookingFor" className="label">Looking for</label>
            <select id="lookingFor" className="field" value={route.lookingFor} onChange={(e) => setRoute({ ...route, lookingFor: e.target.value as LookingFor })}>
              {LOOKING_FOR.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="note" className="label">Note (optional)</label>
            <textarea id="note" className="field" rows={3} maxLength={NOTE_MAX} placeholder="Anything that helps, e.g. early starts, budget stay" value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="note-count" />
            <p id="note-count" className="hint text-right">{`${note.length} / ${NOTE_MAX}`}</p>
          </div>
        </section>
        {/* Stays above the tab bar on a phone, so Post trip is always in reach. */}
        <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-5 space-y-2 bg-canvas px-5 py-3 shadow-[0_-8px_12px_-8px_rgb(0_0_0/0.15)] md:static md:mx-0 md:px-0 md:shadow-none">
          {summary && <p className="font-semibold">{summary}</p>}
          {formErrors.length > 0 && (
            <div role="alert" className="error">
              {formErrors.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
              {formErrors.includes(LIMIT_MESSAGE) && <Link to="/trips" className="btn-secondary btn-sm mt-2">Go to My trips</Link>}
            </div>
          )}
          <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Posting…' : 'Post trip'}</button>
        </div>
      </form>
    </div>
  )
}
