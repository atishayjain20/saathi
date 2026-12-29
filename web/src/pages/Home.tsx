import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { type Trip } from '../api'
import { useAuth } from '../auth'
import { Verified } from '../components'
import { DestinationPhoto, PopularPlaces } from '../destinations'
import { formatDateRangeShort, isOpenTrip } from '../dates'
import { useGuestTrips, useReloadWhenGuestTripsMove } from '../guestTrips'
import { MODE_LABEL, WOMEN_ONLY_TRIP_PATH } from '../labels'
import { useApiData } from '../useApiData'

const bannerText = {
  NONE: 'You are not verified yet. Verify your ID to like travellers.',
  PENDING: 'Your ID is under review. We will finish within 24 hours.',
  REJECTED: 'Your ID was rejected. Please try again with a clearer image or a different ID.',
}

const tile = 'flex min-h-22 flex-col items-center justify-center gap-1 rounded-3xl bg-surface p-3 text-center text-base font-bold hover:bg-surface-muted'
const TILE_ICONS = {
  trips: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" /></>,
  find: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5" /></>,
  post: <path d="M12 5v14M5 12h14" />,
}
function Tile({ to, icon, children }: { to: string; icon: keyof typeof TILE_ICONS; children: ReactNode }) {
  return (
    <Link to={to} className={tile}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 text-primary" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{TILE_ICONS[icon]}</svg>
      {children}
    </Link>
  )
}

/** The big photo card at the top: the next trip, or an invitation to plan one. */
function Hero({ city, title, line, chips, to, action }: { city?: string; title: string; line?: string; chips?: string[]; to: string; action: string }) {
  return (
    <DestinationPhoto city={city} eager className="flex min-h-60 flex-col justify-end rounded-3xl p-5">
      <p className="text-2xl leading-8 font-extrabold tracking-tight">{title}</p>
      {line && <p className="mt-1 text-sm font-medium">{line}</p>}
      {chips && <div className="mt-2 flex flex-wrap gap-2">{chips.map((chip) => <span key={chip} className="rounded-full bg-white/20 px-3 py-1 text-sm font-semibold">{chip}</span>)}</div>}
      {/* White on a photo with the scrim: always readable, in both themes. */}
      <Link to={to} className="btn mt-4 w-full bg-white text-[#17211f] hover:bg-white/90 md:w-fit">{action}</Link>
    </DestinationPhoto>
  )
}

function GuestHome() {
  const saved = useGuestTrips().length
  return (
    <div className="space-y-6 md:grid md:grid-cols-3 md:gap-6 md:space-y-0">
      <div className="space-y-6 md:col-span-2">
        <h1 className="h1">Plan your trip</h1>
        <Hero title="Where to next?" line="Post where and when you are going." to="/trips/new" action="Post a trip" />
        {saved > 0 && <p className="font-medium">You have {saved} {saved === 1 ? 'trip' : 'trips'} saved on this phone.</p>}
      </div>
      <div className="space-y-4">
        <div className="rounded-3xl bg-primary-soft p-4">
          <p>Trips are saved on this phone only. Log in to find travellers going your way and chat with them.</p>
          <Link to="/login" className="btn-secondary btn-sm mt-3">Log in</Link>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Tile to="/trips" icon="trips">My trips</Tile>
          <Tile to="/search" icon="find">Find travellers</Tile>
        </div>
      </div>
      <div className="md:col-span-3"><PopularPlaces heading="Popular routes" /></div>
    </div>
  )
}

function MemberHome() {
  const { user } = useAuth()
  const status = user!.verificationStatus
  const firstName = user!.name?.split(' ')[0]
  // A failed or slow load only means the card shows the invitation instead of the next trip.
  const { data, retry } = useApiData<Trip[]>('/trips/mine')
  useReloadWhenGuestTripsMove(retry)
  const next = data?.find(isOpenTrip)

  return (
    <div className="space-y-6 md:grid md:grid-cols-3 md:gap-6 md:space-y-0">
      <div className="space-y-6 md:col-span-2">
        <div>
          <h1 className="h1">Hi, {firstName}{status === 'APPROVED' && <Verified />}</h1>
          <p className="text-sm font-medium text-muted">Where to next?</p>
        </div>
        {next ? (
          <Hero
            city={next.destCity.name}
            title={`${next.sourceCity.name} → ${next.destCity.name}`}
            line={formatDateRangeShort(next.dateFrom, next.dateTo)}
            chips={[MODE_LABEL[next.mode]]}
            to={`/search?trip=${next.id}`}
            action="Find companions"
          />
        ) : (
          <Hero title="Plan your first trip" line="Post where and when you are going." to="/trips/new" action="Post a trip" />
        )}
      </div>
      <div className="space-y-4">
        {status !== 'APPROVED' && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-3xl bg-surface p-4">
            <p className="grow">{bannerText[status]}</p>
            {(status === 'NONE' || status === 'REJECTED') && <Link to="/verify" className="btn-secondary btn-sm">Verify my ID</Link>}
          </div>
        )}
        {user!.gender === 'FEMALE' && (
          <section aria-labelledby="women-only" className="rounded-3xl bg-primary-soft p-4">
            <h2 id="women-only" className="font-bold">Women-only trips</h2>
            <p className="mt-1">Only women see a women-only trip, and you see only women for it.</p>
            <Link to={WOMEN_ONLY_TRIP_PATH} className="btn-secondary btn-sm mt-3">Post a women-only trip</Link>
          </section>
        )}
        <div className="grid grid-cols-2 gap-3">
          {next ? <Tile to="/trips/new" icon="post">Post a trip</Tile> : <Tile to="/search" icon="find">Find travellers</Tile>}
          <Tile to="/trips" icon="trips">My trips</Tile>
        </div>
      </div>
      <div className="md:col-span-3"><PopularPlaces heading="Popular routes" /></div>
    </div>
  )
}

export default function Home() {
  return useAuth().user ? <MemberHome /> : <GuestHome />
}
