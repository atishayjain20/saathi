import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { api, type DeckItem } from '../../api'
import { useAuth } from '../../auth'
import { Avatar, ConfirmDialog, Dialog, Menu, nameOrFallback, Rating, Verified } from '../../components'
import { DestinationPhoto } from '../../destinations'
import { formatTripDates } from '../../dates'
import ReportDialog from '../../ReportDialog'
import { DRINKING_LABEL, GENDER_LABEL, groupLine, INTEREST_LABEL, isGroupFull, MODE_LABEL, PROMPT_LABEL, SLEEP_HABIT_LABEL, SMOKING_LABEL, TRAVEL_STYLE_LABEL } from '../../labels'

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

export type SafetyDialog = { kind: 'report' | 'block'; owner: DeckItem['owner'] } | null

/** The Report and Block dialogs opened from a card or row. `onBlocked` runs after the block was saved, so the page can drop that person's trips. */
export function SafetyDialogs({ dialog, onClose, onBlocked }: { dialog: SafetyDialog; onClose: () => void; onBlocked: (owner: DeckItem['owner']) => void }) {
  if (dialog?.kind === 'report') return <ReportDialog userId={dialog.owner.id} name={dialog.owner.name} onClose={onClose} />
  if (dialog?.kind !== 'block') return null
  const { owner } = dialog
  return (
    <ConfirmDialog
      title={`Block ${nameOrFallback(owner.name)}?`}
      confirmLabel="Yes, block"
      onClose={onClose}
      onConfirm={async () => {
        await api('/blocks', { method: 'POST', body: { userId: owner.id } })
        onBlocked(owner)
        onClose()
      }}
    >
      <p>You and {nameOrFallback(owner.name)} will not see each other's trips or messages. You can unblock in Settings.</p>
    </ConfirmDialog>
  )
}

const menuItems = ({ onReport, onBlock }: DeckHandlers) => [
  { label: 'Report', onSelect: onReport },
  { label: 'Block', onSelect: onBlock },
]

const ROUND_BUTTON = 'inline-flex items-center justify-center rounded-full shadow-fab motion-safe:transition-transform duration-100 motion-safe:active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const HEART = 'M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z'

/** Whether a card can be liked, or for a group asked to join: a full group can only be skipped. */
const canLike = (item: DeckItem) => !item.group || !isGroupFull(item.group)

/** Skip (left) and Like (right) as buttons: the way to swipe with a keyboard or a screen reader. A group card has "Request to join" in place of Like, and a full group only Skip. */
export function SwipeButtons({ name, group, disabled, onSwipe }: { name: string; group: DeckItem['group']; disabled: boolean; onSwipe: (action: Action) => void }) {
  return (
    <>
      <button type="button" aria-label={`Skip ${name}`} disabled={disabled} onClick={() => onSwipe('PASS')} className={`${ROUND_BUTTON} size-14 border border-line-strong bg-surface text-ink`}>
        <svg {...ICON} className="size-7"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      {group ? (
        !isGroupFull(group) && (
          <button type="button" aria-label={`Request to join ${name}'s group`} disabled={disabled} onClick={() => onSwipe('LIKE')} className={`${ROUND_BUTTON} h-16 gap-2 bg-primary px-6 text-base font-bold text-on-primary`}>
            <svg {...ICON} className="size-6"><circle cx="10" cy="8" r="4" /><path d="M2 21c0-4 3.6-6 8-6M18 9v6M15 12h6" /></svg>
            Request to join
          </button>
        )
      ) : (
        <button type="button" aria-label={`Like ${name}`} disabled={disabled} onClick={() => onSwipe('LIKE')} className={`${ROUND_BUTTON} size-16 bg-primary text-on-primary`}>
          <svg {...ICON} className="size-8" fill="currentColor"><path d={HEART} /></svg>
        </button>
      )}
    </>
  )
}

/** The person's photo, filling its box. With none, the destination photo stands in, with their initial and a line saying why. */
export function Photo({ item }: { item: Pick<DeckItem, 'destCity'> & { owner: Pick<DeckItem['owner'], 'name' | 'photoUrl'> } }) {
  const name = nameOrFallback(item.owner.name)
  return item.owner.photoUrl ? (
    <img src={item.owner.photoUrl} alt={`Photo of ${name}`} draggable={false} className="size-full bg-surface-muted object-cover" />
  ) : (
    <DestinationPhoto city={item.destCity.name} className="flex size-full flex-col items-center justify-center gap-2">
      <div aria-hidden="true" className="flex size-24 items-center justify-center rounded-full bg-surface-muted text-5xl font-extrabold text-muted">{name.charAt(0)}</div>
      <p className="text-sm font-semibold">No photo yet</p>
    </DestinationPhoto>
  )
}

/** "Jaipur → Kasol · 40 km from Manali": the route, with how far a nearby place is from my own destination. */
const routeLine = (item: DeckItem, myDestination: string) =>
  `${item.sourceCity.name} → ${item.destCity.name}${typeof item.distanceKm === 'number' ? ` · ${Math.round(item.distanceKm)} km from ${myDestination}` : ''}`

const chip = 'rounded-full bg-white/20 px-3 py-1 text-sm font-semibold'

/**
 * What a traveller chose to share beyond the card: habits, interests (the ones I share first, marked with a check),
 * prompt answers and whether Instagram is linked. Used in the profile sheet, the list row and a host's join request.
 * Shows nothing for what is not set. Never shows the handle: only a match gets it, in the chat.
 */
export function TravellerDetails({ owner }: { owner: Omit<DeckItem['owner'], 'id'> }) {
  const mine = useAuth().user?.interests ?? []
  const habits = [TRAVEL_STYLE_LABEL[owner.travelStyle ?? ''], SLEEP_HABIT_LABEL[owner.sleepHabit ?? ''], SMOKING_LABEL[owner.smoking ?? ''], DRINKING_LABEL[owner.drinking ?? '']].filter(Boolean)
  const shared = (interest: string) => mine.includes(interest)
  const interests = [...owner.interests].sort((a, b) => Number(shared(b)) - Number(shared(a)))
  const prompts = owner.prompts.filter((p) => PROMPT_LABEL[p.promptId])
  if (habits.length === 0 && interests.length === 0 && prompts.length === 0 && !owner.instagramLinked) return null
  return (
    <div className="space-y-2 py-1">
      {habits.length > 0 && <p>{habits.join(' · ')}</p>}
      {interests.length > 0 && (
        <ul aria-label="Interests" className="flex flex-wrap gap-2">
          {interests.map((interest) => {
            const label = INTEREST_LABEL[interest] ?? interest
            return (
              <li key={interest} className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 text-sm ${shared(interest) ? 'border-primary bg-primary-soft font-semibold' : 'border-line-strong'}`}>
                {shared(interest) && <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>}
                {label}
                {shared(interest) && <span className="sr-only">, in common</span>}
              </li>
            )
          })}
        </ul>
      )}
      {prompts.map((p) => (
        <div key={p.promptId}>
          <p className="text-sm font-bold">{PROMPT_LABEL[p.promptId]}</p>
          <p className="break-words">{p.answer}</p>
        </div>
      ))}
      {owner.instagramLinked && <p className="text-sm font-semibold">Instagram linked</p>}
    </div>
  )
}

/** Everything about the person that does not fit on the card. */
function ProfileSheet({ item, myDestination, onClose, ...handlers }: DeckHandlers & { item: DeckItem; myDestination: string; onClose: () => void }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  const row = 'flex min-h-12 w-full items-center border-t border-line text-left font-semibold hover:bg-surface-muted'
  return (
    <Dialog title={name} onClose={onClose}>
      <div className="flex items-center gap-3">
        <Avatar url={owner.photoUrl} name={owner.name} className="size-20" />
        <div>
          <p>{owner.age}, {GENDER_LABEL[owner.gender]}{owner.homeCity && <>, {owner.homeCity.name}, {owner.homeCity.state}</>}{owner.verified && <Verified />}<Rating rating={owner.rating} className="ml-2" /></p>
        </div>
      </div>
      <div className="mt-3 space-y-1">
        <p className="font-semibold">{routeLine(item, myDestination)}</p>
        {item.group && <p className="font-semibold">{groupLine(item.group)}</p>}
        {item.note && <p>{item.note}</p>}
        {owner.languages.length > 0 && <p>Speaks {owner.languages.join(', ')}</p>}
        <TravellerDetails owner={owner} />
        {owner.bio && <p className="break-words text-muted">{owner.bio}</p>}
      </div>
      <div className="mt-4">
        <button type="button" className={row} onClick={() => (onClose(), handlers.onReport())}>Report {name}</button>
        <button type="button" className={row} onClick={() => (onClose(), handlers.onBlock())}>Block {name}</button>
        <button type="button" className="btn-secondary mt-3 w-full" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  )
}

/** The top card. Drag it past 100px (or flick it) to skip or like; the buttons and arrow keys do the same. */
/** `tip` is a first-visit hint shown over the photo; it sits before the ⋯ menu in the page, so an open menu stays on top of it. */
export function DeckCard({ item, myDestination, leaving, disabled, tip, ...handlers }: DeckHandlers & { item: DeckItem; myDestination: string; leaving: Action | null; disabled: boolean; tip?: ReactNode }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  const [dx, setDx] = useState(0)
  const [sheet, setSheet] = useState(false)
  const drag = useRef<{ x: number; at: number } | null>(null)
  const reduced = reducedMotion()
  const likeable = canLike(item)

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
    if (moved > 0 && !likeable) return
    if (Math.abs(moved) >= SWIPE_DISTANCE_PX || (Math.abs(moved) >= FLICK_MIN_PX && speed >= FLICK_PX_PER_MS)) handlers.onSwipe(moved > 0 ? 'LIKE' : 'PASS')
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled || event.target !== event.currentTarget) return
    if (event.key === 'ArrowLeft') handlers.onSwipe('PASS')
    if (event.key === 'ArrowRight' && likeable) handlers.onSwipe('LIKE')
  }

  const away = leaving === 'LIKE' ? 1 : -1
  const transform = leaving ? `translateX(${away * 150}%) rotate(${away * 8}deg)` : `translateX(${dx}px)${reduced ? '' : ` rotate(${Math.max(-8, Math.min(8, dx / 20))}deg)`}`
  // A stamp fades in as the card moves its way, and is fully shown while the card flies off that way.
  const stampOpacity = (direction: 1 | -1) => (direction === 1 && !likeable ? 0 : leaving ? (away === direction ? 1 : 0) : Math.min(Math.max(dx * direction, 0) / SWIPE_DISTANCE_PX, 1))
  // Filled pills with an icon and a word, so the stamps do not rely on colour.
  const stamp = 'pointer-events-none absolute top-16 inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-2xl font-extrabold tracking-wider'

  return (
    <>
    <article
      aria-label={name}
      tabIndex={0}
      data-deck-item
      className="relative origin-bottom touch-pan-y select-none rounded-3xl bg-surface shadow-card"
      style={{ transform, transition: dx !== 0 || reduced ? 'none' : 'transform 200ms ease-out' }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => drag.current && setDx(event.clientX - drag.current.x)}
      onPointerUp={onPointerUp}
      onPointerCancel={() => ((drag.current = null), setDx(0))}
      onKeyDown={onKeyDown}
    >
      <div className="relative h-[calc(100vh-19rem)] max-h-[640px] min-h-96 w-full overflow-hidden rounded-3xl supports-[height:1dvh]:h-[calc(100dvh-19rem)]">
        <Photo item={item} />
        <div className="absolute inset-x-0 bottom-0 space-y-2 bg-linear-to-t from-black/80 via-black/65 to-transparent p-5 pt-24 text-white">
          <h2 className="text-[2rem] leading-9 font-extrabold tracking-tight">{name}, {owner.age}{owner.verified && <Verified />}<Rating rating={owner.rating} className="ml-2 align-middle text-base" /></h2>
          <p className="flex items-start gap-1.5 font-semibold">
            <svg {...ICON} className="mt-1 size-4 shrink-0"><circle cx="6" cy="12" r="2" /><circle cx="18" cy="12" r="2" /><path d="M8 12h8" /></svg>
            {routeLine(item, myDestination)}
          </p>
          <div className="flex flex-wrap gap-2 pr-12">
            {item.group && <span className={chip}>{groupLine(item.group)}</span>}
            <span className={chip}>{formatTripDates(item, 'long')}</span>
            <span className={chip}>{MODE_LABEL[item.mode]}</span>
            {item.sameTrain && <span className={chip}>Same train {item.sameTrain.number}</span>}
            {item.inCommon > 0 && <span className={chip}>{item.inCommon} in common</span>}
          </div>
        </div>
        <p aria-hidden="true" className={`${stamp} left-6 -rotate-12 bg-primary text-on-primary`} style={{ opacity: stampOpacity(1) }}>
          {item.group ? <svg {...ICON} className="size-6"><circle cx="10" cy="8" r="4" /><path d="M2 21c0-4 3.6-6 8-6M18 9v6M15 12h6" /></svg> : <svg {...ICON} className="size-6" fill="currentColor"><path d={HEART} /></svg>}{item.group ? 'REQUEST' : 'LIKE'}
        </p>
        <p aria-hidden="true" className={`${stamp} right-6 rotate-12 bg-ink text-canvas`} style={{ opacity: stampOpacity(-1) }}>
          <svg {...ICON} className="size-6"><path d="M6 6l12 12M18 6L6 18" /></svg>SKIP
        </p>
      </div>
      {tip && <div className="absolute inset-x-3 top-16">{tip}</div>}
      <div className="absolute right-2 top-2 rounded-full bg-black/50 text-white"><Menu items={menuItems(handlers)} toggleClassName="inline-flex size-11 items-center justify-center rounded-full hover:bg-white/20" /></div>
      <button type="button" aria-label={`About ${name}`} onClick={() => setSheet(true)} className="absolute bottom-4 right-4 inline-flex size-11 items-center justify-center rounded-full bg-white/25 text-white hover:bg-white/40">
        <svg {...ICON} className="size-6"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>
      </button>
    </article>
    {/* Outside the article: its transform would otherwise become the sheet's frame instead of the screen. */}
    {sheet && <ProfileSheet item={item} myDestination={myDestination} onClose={() => setSheet(false)} {...handlers} />}
    </>
  )
}

/** One traveller in the list view: a flat row with a hairline divider. */
export function DeckRow({ item, myDestination, disabled, ...handlers }: DeckHandlers & { item: DeckItem; myDestination: string; disabled: boolean }) {
  const { owner } = item
  const name = nameOrFallback(owner.name)
  return (
    <li data-deck-item tabIndex={-1} className="border-b border-line py-4 last:border-b-0">
      <div className="flex gap-3">
        <Avatar url={owner.photoUrl} name={owner.name} className="size-18" />
        <div className="min-w-0 grow">
          <h2 className="text-[1.0625rem] leading-snug font-bold">{name}{owner.verified && <Verified />}<Rating rating={owner.rating} className="ml-2 align-middle text-sm" /></h2>
          <p className="text-sm text-muted">{owner.age}, {GENDER_LABEL[owner.gender]}</p>
          {item.inCommon > 0 && <p className="text-sm font-semibold">{item.inCommon} in common</p>}
        </div>
        <Menu items={menuItems(handlers)} />
      </div>
      <p className="mt-2 font-semibold">{routeLine(item, myDestination)}</p>
      <p className="text-sm text-muted">{formatTripDates(item, 'long')}, {MODE_LABEL[item.mode]}</p>
      {item.group && <p className="text-sm font-semibold">{groupLine(item.group)}</p>}
      {item.sameTrain && <p className="mt-1"><span className="chip">Same train {item.sameTrain.number}</span></p>}
      {owner.languages.length > 0 && <p className="text-sm text-muted">Speaks {owner.languages.join(', ')}</p>}
      <div className="text-sm"><TravellerDetails owner={owner} /></div>
      {owner.bio && <p className="break-words text-sm text-muted">{owner.bio}</p>}
      <div className="mt-3 flex items-center gap-3">
        <SwipeButtons name={name} group={item.group} disabled={disabled} onSwipe={handlers.onSwipe} />
      </div>
    </li>
  )
}
