import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api, webRoot, type SharedTripCard, type SharedTripMember, type Trip } from '../../api'
import { useAuth } from '../../auth'
import { LoadFailed, Loading, nameOrFallback, Rating, Verified } from '../../components'
import { formatTripDates } from '../../dates'
import { GENDER_LABEL, groupLine, isGroupFull, LOOKING_FOR_LABEL, MODE_LABEL } from '../../labels'
import { openUri } from '../../safety/sos'
import { useApiData } from '../../useApiData'
import { likeIntentOf, TOO_MANY } from './Browse'
import { Photo, TravellerDetails } from './SwipeCard'

const HASH = '#trip='
const NOT_WORKING = 'This link no longer works. The trip may be closed or over.'

/** Asks the server for this person's share link to the trip, then opens WhatsApp with the message and the link. Throws when the server refuses, so the caller can show why. */
export async function shareTripOnWhatsApp(trip: Pick<Trip, 'id' | 'destCity' | 'dateFrom' | 'dateTo' | 'dateFlex'>) {
  const { token } = await api<{ token: string }>(`/trips/${trip.id}/share`, { method: 'POST' })
  // The token sits after # so GitHub Pages never logs it.
  const text = `Mere saath chalega koi? ${trip.destCity.name}, ${formatTripDates(trip)}. Saathi par dekho: ${webRoot()}${HASH}${token}`
  openUri(`https://wa.me/?text=${encodeURIComponent(text)}`)
}

const ONLY = { WOMEN: 'women', MEN: 'men' } as const

/** What the viewer can do with the card, from the server's answer for a logged-in member. */
function MemberAction({ shared }: { shared: SharedTripMember }) {
  const navigate = useNavigate()
  const { item, like } = shared
  if (like === 'OWN_TRIP') return <p>This is your trip. <Link to="/trips" className="inline-flex min-h-11 items-center font-bold text-link underline">My trips</Link></p>
  if (like === 'GENDER') return <p>This trip is for {ONLY[item.lookingFor as keyof typeof ONLY]} only, so you can't like it.</p>
  if (like === 'NOT_AVAILABLE') return <p>You can't like this trip.</p>
  const name = nameOrFallback(item.owner.name)
  const full = !!item.group && isGroupFull(item.group)
  return (
    <>
      <button type="button" className="btn w-full" disabled={full} aria-label={item.group ? `Request to join ${name}'s group` : `Like ${name}`} onClick={() => navigate('/trips/new', { state: { like: likeIntentOf(item) } })}>
        {item.group ? 'Request to join' : 'Like'}
      </button>
      {full && <p className="mt-2 text-sm text-muted">This group is full.</p>}
    </>
  )
}

function NotWorking() {
  return (
    <div role="status" className="space-y-2 rounded-2xl bg-surface-muted p-4">
      <p className="font-medium">{NOT_WORKING}</p>
      <Link to="/browse" className="inline-flex min-h-11 items-center font-bold text-link underline">Browse trips</Link>
    </div>
  )
}

function Loaded({ token }: { token: string }) {
  const { user } = useAuth()
  // A logged-in member with a complete profile asks the member route, which also says whether Like is allowed.
  const member = !!user?.profileComplete
  const { data, error, errorStatus, loading, retry } = useApiData<SharedTripCard | SharedTripMember>(`/trips/shared/${encodeURIComponent(token)}${member ? '/member' : ''}`)

  if (loading) {
    return (
      <>
        <p role="status" className="font-medium">Waking up… this can take up to a minute.</p>
        <Loading rows={2} className="h-40" />
      </>
    )
  }
  if (errorStatus === 404) return <NotWorking />
  if (error) return <LoadFailed messages={errorStatus === 429 ? [TOO_MANY] : error} onRetry={retry} />

  const shared = member ? (data as SharedTripMember) : undefined
  const card = shared ? shared.item : (data as SharedTripCard)
  const { owner } = card
  const name = nameOrFallback(owner.name)
  return (
    <article aria-label={name} className="overflow-hidden rounded-3xl bg-surface">
      <div className="h-80 w-full overflow-hidden"><Photo item={card} /></div>
      <div className="space-y-1 p-5">
        <h1 className="text-[1.75rem] leading-8 font-extrabold tracking-tight">{name}, {owner.age}{owner.verified && <Verified />}<Rating rating={owner.rating} className="ml-2 align-middle text-base" /></h1>
        <p className="text-muted">{GENDER_LABEL[owner.gender]}{owner.homeCity && <>, {owner.homeCity.name}, {owner.homeCity.state}</>}</p>
        <p className="pt-2 font-semibold">{card.sourceCity.name} → {card.destCity.name}</p>
        <p>{formatTripDates(card, 'long')}, {MODE_LABEL[card.mode]}</p>
        <p>Looking for: {LOOKING_FOR_LABEL[card.lookingFor]}</p>
        {card.group && <p className="font-semibold">{groupLine(card.group)}</p>}
        {card.note && <p className="break-words">{card.note}</p>}
        {owner.languages.length > 0 && <p>Speaks {owner.languages.join(', ')}</p>}
        <TravellerDetails owner={owner} />
        {owner.bio && <p className="break-words text-muted">{owner.bio}</p>}
      </div>
      <div className="border-t border-line p-5">
        {shared ? (
          <MemberAction shared={shared} />
        ) : user ? (
          <p>Complete your profile to like this trip. <Link to="/profile" className="inline-flex min-h-11 items-center font-bold text-link underline">Complete your profile</Link></p>
        ) : (
          <Link to="/login" state={{ from: `/${HASH}${token}` }} className="btn w-full">Log in to like</Link>
        )}
      </div>
    </article>
  )
}

/** A trip someone shared on WhatsApp, opened from `/#trip=<token>`. A guest sees the full card and is asked to log in to like it. */
export default function SharedTrip() {
  const { hash } = useLocation()
  const token = hash.startsWith(HASH) ? hash.slice(HASH.length) : ''
  return (
    <section className="space-y-3">
      <meta name="robots" content="noindex" />
      {token ? <Loaded token={token} /> : <NotWorking />}
    </section>
  )
}
