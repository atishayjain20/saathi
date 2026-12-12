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

/** Skip (left) and Like (right) as buttons: the way to swipe with a keyboard or a screen reader. */
export function SwipeButtons({ name, disabled, onSwipe }: { name: string; disabled: boolean; onSwipe: (action: Action) => void }) {
  return (
    <>
      <button type="button" aria-label={`Skip ${name}`} disabled={disabled} onClick={() => onSwipe('PASS')} className="btn-secondary min-w-16 text-2xl">
        <span aria-hidden="true">✕</span>
      </button>
      <button type="button" aria-label={`Like ${name}`} disabled={disabled} onClick={() => onSwipe('LIKE')} className="btn min-w-16 text-2xl">
        <span aria-hidden="true">✓</span>
      </button>
    </>
  )
}

function Photo({ item }: { item: DeckItem }) {
  const name = nameOrFallback(item.owner.name)
  return item.owner.photoUrl ? (
    <img src={item.owner.photoUrl} alt={`Photo of ${name}`} draggable={false} className="aspect-[4/3] w-full rounded-t-xl bg-stone-200 object-cover" />
  ) : (
    <div aria-hidden="true" className="flex aspect-[4/3] w-full items-center justify-center rounded-t-xl bg-stone-200 text-6xl font-semibold text-stone-600">
      {name.charAt(0)}
    </div>
  )
}

/** The top card. Drag it past 100px (or flick it) to skip or like; the buttons and arrow keys do the same. */
export function DeckCard({ item, leaving, disabled, ...handlers }: DeckHandlers & { item: DeckItem; leaving: Action | null; disabled: boolean }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  const [dx, setDx] = useState(0)
  const drag = useRef<{ x: number; at: number } | null>(null)
  const reduced = reducedMotion()

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (disabled || event.button !== 0 || (event.target as HTMLElement).closest('button, a, select')) return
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

  return (
    <article
      aria-label={name}
      tabIndex={0}
      data-deck-item
      className="relative touch-pan-y select-none rounded-xl border border-stone-300 bg-white shadow-sm"
      style={{ transform, transition: dx !== 0 || reduced ? 'none' : 'transform 200ms ease-out' }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => drag.current && setDx(event.clientX - drag.current.x)}
      onPointerUp={onPointerUp}
      onPointerCancel={() => ((drag.current = null), setDx(0))}
      onKeyDown={onKeyDown}
    >
      <Photo item={item} />
      <div className="absolute right-2 top-2"><Menu items={menuItems(handlers)} /></div>
      {Math.abs(dx) > 30 && (
        <p aria-hidden="true" className={`absolute left-3 top-3 rounded-lg px-3 py-1 text-xl font-bold text-white ${dx > 0 ? 'bg-teal-700' : 'bg-stone-700'}`}>{dx > 0 ? 'Like' : 'Skip'}</p>
      )}
      <div className="space-y-1 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold">{name}</h2>
          {owner.verified && <p className="rounded-full bg-teal-100 px-2 text-sm font-medium text-teal-900">Verified</p>}
        </div>
        <p>{owner.age}, {GENDER_LABEL[owner.gender]}{owner.homeCity && <>, {owner.homeCity.name}, {owner.homeCity.state}</>}</p>
        <p className="pt-1 font-medium">{item.sourceCity.name} → {item.destCity.name}</p>
        <p>{formatDateRange(item.dateFrom, item.dateTo)}, {MODE_LABEL[item.mode]}</p>
        {item.note && <p>{item.note}</p>}
        {owner.languages.length > 0 && <p>Speaks {owner.languages.join(', ')}</p>}
        {owner.bio && <p className="break-words text-stone-700">{owner.bio}</p>}
      </div>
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
          {owner.verified && <p className="inline-block rounded-full bg-teal-100 px-2 text-sm font-medium text-teal-900">Verified</p>}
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
