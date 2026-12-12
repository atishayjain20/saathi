import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { DeckItem } from '../../api'
import { Avatar, Menu, nameOrFallback } from '../../components'
import { formatDateRange } from '../../dates'
import { GENDER_LABEL, MODE_LABEL } from '../../labels'

export type Action = 'LIKE' | 'PASS'
export interface DeckHandlers {
  onSwipe: (action: Action) => void
  onReport: () => void
  onBlock: () => void
}

const SWIPE_DISTANCE_PX = 100
// A short, quick flick counts too: at least 30px at 0.5px per millisecond or faster.
const FLICK_MIN_PX = 30
const FLICK_PX_PER_MS = 0.5
const now = () => performance.now()
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

const menuItems = ({ onReport, onBlock }: DeckHandlers) => [
  { label: 'Report', onSelect: onReport },
  { label: 'Block', onSelect: onBlock },
]

const ROUND_BUTTON = 'inline-flex size-16 items-center justify-center rounded-full shadow-fab transition-transform duration-100 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', className: 'size-8', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Skip (left) and Like (right) as buttons: the way to swipe with a keyboard or a screen reader. */
export function SwipeButtons({ name, disabled, onSwipe }: { name: string; disabled: boolean; onSwipe: (action: Action) => void }) {
  return (
    <>
      <button type="button" aria-label={`Skip ${name}`} disabled={disabled} onClick={() => onSwipe('PASS')} className={`${ROUND_BUTTON} border border-stone-200 bg-white text-ink`}>
        <svg {...ICON}><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <button type="button" aria-label={`Like ${name}`} disabled={disabled} onClick={() => onSwipe('LIKE')} className={`${ROUND_BUTTON} bg-linear-to-br from-brand-500 to-accent text-white`}>
        <svg {...ICON} fill="currentColor"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" /></svg>
      </button>
    </>
  )
}

/** The person's photo, filling its box; a warm gradient with their initial when they have none. */
export function Photo({ item }: { item: DeckItem }) {
  const name = nameOrFallback(item.owner.name)
  return item.owner.photoUrl ? (
    <img src={item.owner.photoUrl} alt={`Photo of ${name}`} draggable={false} className="size-full bg-stone-200 object-cover" />
  ) : (
    <div aria-hidden="true" className="photo-fallback size-full text-8xl">{name.charAt(0)}</div>
  )
}

const chip = 'rounded-full bg-white/20 px-3 py-1 text-sm font-semibold'

/** The top card. Drag it past 100px (or flick it) to skip or like; the buttons and arrow keys do the same. */
export function DeckCard({ item, leaving, disabled, ...handlers }: DeckHandlers & { item: DeckItem; leaving: Action | null; disabled: boolean }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  const [dx, setDx] = useState(0)
  const drag = useRef<{ x: number; at: number } | null>(null)
  const reduced = reducedMotion()

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (disabled || event.button !== 0 || (event.target as HTMLElement).closest('button, a, select, summary')) return
    drag.current = { x: event.clientX, at: now() }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return
    const moved = event.clientX - drag.current.x
    const speed = Math.abs(moved) / Math.max(now() - drag.current.at, 1)
    drag.current = null
    setDx(0)
    if (Math.abs(moved) >= SWIPE_DISTANCE_PX || (Math.abs(moved) >= FLICK_MIN_PX && speed >= FLICK_PX_PER_MS)) handlers.onSwipe(moved > 0 ? 'LIKE' : 'PASS')
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled || event.target !== event.currentTarget) return
    if (event.key === 'ArrowLeft') handlers.onSwipe('PASS')
    if (event.key === 'ArrowRight') handlers.onSwipe('LIKE')
  }

  const away = leaving === 'LIKE' ? 1 : -1
  const transform = leaving ? `translateX(${away * 150}%) rotate(${away * 15}deg)` : `translateX(${dx}px)${reduced ? '' : ` rotate(${dx / 20}deg)`}`
  // A stamp fades in as the card moves its way, and is fully shown while the card flies off that way.
  const stampOpacity = (direction: 1 | -1) => (leaving ? (away === direction ? 1 : 0) : Math.min(Math.max(dx * direction, 0) / SWIPE_DISTANCE_PX, 1))
  const stamp = 'pointer-events-none absolute top-16 rounded-lg border-4 border-white px-3 py-1 text-3xl font-extrabold tracking-wider text-white'

  return (
    <article
      aria-label={name}
      tabIndex={0}
      data-deck-item
      className="relative origin-bottom touch-pan-y select-none rounded-3xl bg-white shadow-card"
      style={{ transform, transition: dx !== 0 || reduced ? 'none' : 'transform 200ms ease-out' }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => drag.current && setDx(event.clientX - drag.current.x)}
      onPointerUp={onPointerUp}
      onPointerCancel={() => ((drag.current = null), setDx(0))}
      onKeyDown={onKeyDown}
    >
      <div className="relative h-[calc(100vh-338px)] max-h-[520px] min-h-80 w-full overflow-hidden rounded-3xl supports-[height:1dvh]:h-[calc(100dvh-338px)]">
        <Photo item={item} />
        <div className="absolute inset-x-0 bottom-0 space-y-2 bg-linear-to-t from-black/80 via-black/60 to-transparent p-4 pt-20 text-white">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-3xl font-extrabold tracking-tight">{name}</h2>
            {owner.verified && <p className="rounded-full bg-brand-100 px-2 text-sm font-semibold text-brand-900">Verified</p>}
          </div>
          <p>{owner.age}, {GENDER_LABEL[owner.gender]}{owner.homeCity && <>, {owner.homeCity.name}, {owner.homeCity.state}</>}</p>
          <div className="flex flex-wrap gap-2">
            <span className={chip}>{item.sourceCity.name} → {item.destCity.name}</span>
            <span className={chip}>{formatDateRange(item.dateFrom, item.dateTo)}</span>
            <span className={chip}>{MODE_LABEL[item.mode]}</span>
          </div>
        </div>
        <p aria-hidden="true" className={`${stamp} left-6 -rotate-12 bg-brand-700`} style={{ opacity: stampOpacity(1) }}>LIKE</p>
        <p aria-hidden="true" className={`${stamp} right-6 rotate-12 bg-stone-800`} style={{ opacity: stampOpacity(-1) }}>SKIP</p>
      </div>
      <div className="absolute right-2 top-2"><Menu items={menuItems(handlers)} /></div>
      {(item.note || owner.languages.length > 0 || owner.bio) && (
        <details className="p-1">
          <summary className="flex min-h-11 cursor-pointer items-center px-2 text-sm font-semibold">About {name}</summary>
          <div className="space-y-1 px-2 pb-2">
            {item.note && <p>{item.note}</p>}
            {owner.languages.length > 0 && <p>Speaks {owner.languages.join(', ')}</p>}
            {owner.bio && <p className="break-words text-stone-700">{owner.bio}</p>}
          </div>
        </details>
      )}
    </article>
  )
}

/** One traveller in the list view. */
export function DeckRow({ item, disabled, ...handlers }: DeckHandlers & { item: DeckItem; disabled: boolean }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  return (
    <li data-deck-item tabIndex={-1} className="card">
      <div className="flex gap-3">
        <Avatar url={owner.photoUrl} name={owner.name} />
        <div className="grow">
          <h2 className="text-lg font-semibold">{name}</h2>
          {owner.verified && <p className="inline-block rounded-full bg-brand-100 px-2 text-sm font-medium text-brand-900">Verified</p>}
          <p>{owner.age}, {GENDER_LABEL[owner.gender]}</p>
        </div>
        <Menu items={menuItems(handlers)} />
      </div>
      <p className="mt-2 font-medium">{item.sourceCity.name} → {item.destCity.name}</p>
      <p>{formatDateRange(item.dateFrom, item.dateTo)}, {MODE_LABEL[item.mode]}</p>
      {owner.languages.length > 0 && <p>Speaks {owner.languages.join(', ')}</p>}
      {owner.bio && <p className="break-words text-stone-700">{owner.bio}</p>}
      <div className="mt-3 flex gap-3">
        <SwipeButtons name={name} disabled={disabled} onSwipe={handlers.onSwipe} />
      </div>
    </li>
  )
}
