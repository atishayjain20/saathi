import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

// Photos live in public/images (credits in CREDITS.md there). A missing file leaves the solid `photo` colour, so every slot still works.
export const PLACES = [
  { slug: 'jaipur', name: 'Jaipur' },
  { slug: 'manali', name: 'Manali' },
  { slug: 'goa', name: 'Goa' },
  { slug: 'rishikesh', name: 'Rishikesh' },
  { slug: 'varanasi', name: 'Varanasi' },
  { slug: 'leh', name: 'Leh' },
  { slug: 'kerala', name: 'Kerala' },
  { slug: 'udaipur', name: 'Udaipur' },
  { slug: 'darjeeling', name: 'Darjeeling' },
  { slug: 'hampi', name: 'Hampi' },
  { slug: 'mumbai', name: 'Mumbai' },
]

// Cities that share a photo with a destination above.
const SAME_PHOTO: Record<string, string> = { munnar: 'kerala', alleppey: 'kerala', alappuzha: 'kerala', kochi: 'kerala', cochin: 'kerala', kumarakom: 'kerala', thekkady: 'kerala', varkala: 'kerala', ladakh: 'leh' }

/** The photo for a city: its own, a shared one, or the generic road-trip picture. */
export function photoSlug(cityName?: string | null) {
  const key = cityName?.trim().toLowerCase() ?? ''
  return PLACES.find((place) => place.slug === key)?.slug ?? SAME_PHOTO[key] ?? 'roadtrip'
}

/** A photo slot. Children sit over a dark-at-the-bottom scrim so white text stays readable. The photo is decorative: put the place name in the text. */
export function DestinationPhoto({ city, className = '', eager, children }: { city?: string | null; className?: string; eager?: boolean; children?: ReactNode }) {
  const slug = photoSlug(city)
  const [failed, setFailed] = useState(false)
  return (
    <div className={`relative isolate overflow-hidden bg-photo text-white ${className}`}>
      {!failed && (
        <img
          src={`${import.meta.env.BASE_URL}images/${slug}.jpg`}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          draggable={false}
          onError={() => setFailed(true)}
          className="absolute inset-0 -z-10 size-full object-cover"
        />
      )}
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-t from-black/75 via-black/45 to-black/10" />
      {children}
    </div>
  )
}

/** A row of destination photos; each opens the trip form with that city as the destination. */
export function PopularPlaces({ heading }: { heading: string }) {
  return (
    <section aria-labelledby="popular-heading">
      <h2 id="popular-heading" className="text-xl font-bold">{heading}</h2>
      <ul className="-mx-5 mt-3 flex scroll-px-5 snap-x gap-3 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 lg:grid-cols-6">
        {PLACES.slice(0, 6).map(({ name }) => (
          <li key={name} className="shrink-0 snap-start">
            <Link to={`/trips/new?to=${encodeURIComponent(name)}`} className="block rounded-3xl">
              <DestinationPhoto city={name} className="h-50 w-40 rounded-3xl sm:w-full">
                <span className="absolute inset-x-3 bottom-3 text-lg font-bold">{name}</span>
              </DestinationPhoto>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
