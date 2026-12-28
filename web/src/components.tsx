import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { errorMessages, type OtherUser, type Rating as RatingValue } from './api'
import { DestinationPhoto } from './destinations'
import { GENDER_LABEL } from './labels'

export const nameOrFallback = (name: string | null) => name ?? 'Unnamed user'

/** A deleted account comes back with no name and no age; that is told apart from a user who just has no name. */
export const otherUserName = (user: OtherUser) => user.name ?? (user.age === null ? 'Deleted user' : 'Unnamed user')

const ICON_PROPS = { 'aria-hidden': true, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Shapes and words carry meaning, never colour alone: an icon goes with every error. */
export function AlertIcon({ className = 'size-5' }: { className?: string }) {
  return <svg {...ICON_PROPS} className={`${className} shrink-0`}><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.01" /></svg>
}

export function LoadFailed({ messages, onRetry }: { messages: string[]; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-3">
      {messages.map((message) => <p key={message} className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
      <button type="button" className="btn-secondary" onClick={onRetry}>Try again</button>
    </div>
  )
}

/** Placeholder blocks while something loads. Screen readers hear "Loading…". */
export function Loading({ rows = 3, className = 'h-16' }: { rows?: number; className?: string }) {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} aria-hidden="true" className={`skeleton ${className}`} />)}
    </div>
  )
}

/** A filled seal with a tick, sized to the text beside it. Put it inside the name's heading. The label keeps "verified" off colour alone. */
export function Verified() {
  return (
    <span role="img" aria-label="Verified" title="Verified" className="ml-1 inline-block size-[1.1em] shrink-0 align-[-0.17em] text-primary">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-full">
        <path fill="currentColor" d="M12 1.5l2.6 2 3.2-.3 1.2 3 2.9 1.4-.5 3.2 1.6 2.8-2.2 2.4-.2 3.2-3.1.8-2 2.6L12 21.4l-2.9 1.2-2-2.6-3.1-.8-.2-3.2-2.2-2.4 1.6-2.8-.5-3.2 2.9-1.4 1.2-3 3.2.3z" />
        <path fill="none" stroke="var(--color-on-primary)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d="M7.8 12.4l3 3 5.6-6.2" />
      </svg>
    </span>
  )
}

/** `★ 4.6 (5)` for the eye; screen readers hear "4.6 stars from 5 reviews". Nothing until the server sends a rating (3 or more reviews). */
export function Rating({ rating, className = '' }: { rating: RatingValue | undefined; className?: string }) {
  if (!rating) return null
  return (
    <span className={`whitespace-nowrap font-semibold ${className}`}>
      <span aria-hidden="true">★ {rating.average.toFixed(1)} ({rating.count})</span>
      <span className="sr-only">{rating.average.toFixed(1)} stars from {rating.count} reviews</span>
    </span>
  )
}

/** The × that closes a tip or notice. 44px touch target; takes its colour from the text around it. */
export function CloseButton({ onClick, label = 'Close', className = '' }: { onClick: () => void; label?: string; className?: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={`flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-current/10 ${className}`}>
      <svg {...ICON_PROPS} className="size-5"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
  )
}

/** A captioned photo, a line of text and one action: what a list shows when it has nothing to show. */
export function EmptyState({ city, title, children, action }: { city?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-3xl bg-surface text-center">
      <DestinationPhoto city={city} className="h-40">
        <p className="absolute inset-x-4 bottom-3 text-left text-sm font-semibold">{city ?? 'On the road'}</p>
      </DestinationPhoto>
      <div className="space-y-2 p-5">
        <p className="text-lg font-bold">{title}</p>
        {children && <div className="text-muted">{children}</div>}
        {action && <div className="pt-2">{action}</div>}
      </div>
    </div>
  )
}

export function Avatar({ url, name, className = 'size-16' }: { url: string | null; name: string | null; className?: string }) {
  const shown = nameOrFallback(name)
  return url ? (
    <img src={url} alt={`Photo of ${shown}`} className={`${className} shrink-0 rounded-full bg-surface-muted object-cover`} />
  ) : (
    <div aria-hidden="true" className={`${className} photo-fallback shrink-0 rounded-full text-xl`}>
      {shown.charAt(0)}
    </div>
  )
}

/** A bordered card named by its heading, so screen readers (and tests) can find it as an "article". */
export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article aria-label={title} className="card">
      {children}
    </article>
  )
}

interface CardListProps<T> {
  heading: string
  items: T[]
  setItems: (items: T[]) => void
  getId: (item: T) => string
  empty: string
  /** Render one card; call `done` once the item has been dealt with to remove it. */
  renderCard: (item: T, done: () => void) => ReactNode
}

/** A list of cards where finished items disappear. Focus then moves to the next card, or to the heading after the last. */
export function CardList<T>({ heading, items, setItems, getId, empty, renderCard }: CardListProps<T>) {
  const headingId = useId()
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null)
  const itemId = (item: T) => `${headingId}-${getId(item)}`

  // Layout effect: focus moves in the same commit that removes the card, so it never lands on a stale element.
  useLayoutEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.id)?.focus()
  }, [focusRequest])

  function remove(item: T) {
    const next = items[items.indexOf(item) + 1]
    setItems(items.filter((i) => i !== item))
    setFocusRequest({ id: next ? itemId(next) : headingId })
  }

  return (
    <section>
      <h2 id={headingId} tabIndex={-1} className="text-xl font-bold">{heading}</h2>
      {items.length === 0 ? (
        <p className="mt-3">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-4">
          {items.map((item) => (
            <li key={getId(item)} id={itemId(item)} tabIndex={-1}>
              {renderCard(item, () => remove(item))}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function ErrorList({ messages }: { messages: string[] }) {
  return messages.length > 0 ? <div role="alert" className="error">{messages.map((message) => <p key={message}>{message}</p>)}</div> : null
}

/** Photo, name, Verified badge, age and gender of the other person on a request or chat. */
export function UserSummary({ user, heading: Heading = 'h2' }: { user: OtherUser; heading?: 'h1' | 'h2' }) {
  return (
    <div className="flex gap-3">
      <Avatar url={user.photoUrl} name={otherUserName(user)} />
      <div>
        <Heading className="text-[1.0625rem] leading-snug font-bold">{otherUserName(user)}{user.verified && <Verified />}</Heading>
        {user.age !== null && user.gender !== null && <p>{user.age}, {GENDER_LABEL[user.gender]}</p>}
      </div>
    </div>
  )
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'

const CONFETTI_COLOURS = ['bg-confetti-1', 'bg-confetti-2', 'bg-confetti-3', 'bg-confetti-4']

/** Decorative pieces that fall once. Each piece's look comes from its index, so rendering stays the same every time. */
function Confetti() {
  return (
    <div data-confetti aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden">
      {Array.from({ length: 24 }, (_, i) => (
        <span
          key={i}
          className={`absolute top-0 h-3 w-2 rounded-xs motion-safe:animate-confetti ${CONFETTI_COLOURS[i % 4]}`}
          style={{ left: `${(i * 37) % 100}%`, '--delay': `${((i * 7) % 10) * 90}ms`, '--drift': `${((i % 5) - 2) * 24}px`, '--spin': `${360 + (i % 4) * 180}deg` } as CSSProperties}
        />
      ))}
    </div>
  )
}

/** A modal sheet (bottom sheet on a phone). Escape closes it, Tab stays inside, and focus returns to where it was. The "celebrate" variant fills the screen. */
export function Dialog({ title, onClose, children, variant }: { title: string; onClose: () => void; children: ReactNode; variant?: 'celebrate' }) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const opener = useRef(document.activeElement)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })

  useEffect(() => {
    const before = opener.current
    // An element that asked for focus itself (autoFocus) keeps it; otherwise the first field or button gets it.
    if (!panel.current!.contains(document.activeElement)) panel.current!.querySelector<HTMLElement>(FOCUSABLE)?.focus()

    // On the document, not the panel: a button that disables itself while sending drops focus to the page,
    // and Escape and Tab must still work then.
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') return close.current()
      if (event.key !== 'Tab') return
      const items = [...panel.current!.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const [first, last] = [items[0], items[items.length - 1]]
      const outside = !panel.current!.contains(document.activeElement)
      const wrapTo = outside ? (event.shiftKey ? last : first) : event.shiftKey && document.activeElement === first ? last : !event.shiftKey && document.activeElement === last ? first : null
      if (wrapTo) {
        event.preventDefault()
        wrapTo.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  const celebrate = variant === 'celebrate'
  return (
    <div className={celebrate ? 'fixed inset-0 z-50 flex items-center justify-center bg-accent p-6 motion-safe:animate-fade-in' : 'fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4'}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={celebrate ? 'max-h-full w-full max-w-md overflow-y-auto text-center text-on-accent' : 'max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-card sm:rounded-3xl'}
      >
        {!celebrate && <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line-strong sm:hidden" />}
        <h2 id={titleId} className={celebrate ? 'text-4xl leading-10 font-extrabold tracking-tight' : 'text-xl font-bold'}>{title}</h2>
        <div className="mt-3">{children}</div>
      </div>
      {celebrate && <Confetti />}
    </div>
  )
}

interface ConfirmDialogProps {
  title: string
  confirmLabel: string
  cancelLabel?: string
  /** Throw to keep the dialog open and show the error; on success the caller closes it. */
  onConfirm: () => Promise<void>
  onClose: () => void
  confirmDisabled?: boolean
  children?: ReactNode
}

export function ConfirmDialog({ title, confirmLabel, cancelLabel = 'Cancel', onConfirm, onClose, confirmDisabled, children }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  async function confirm() {
    setBusy(true)
    setErrors([])
    try {
      await onConfirm()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title={title} onClose={onClose}>
      {children}
      <ErrorList messages={errors} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy || confirmDisabled} onClick={confirm}>{confirmLabel}</button>
        {/* With no field to type in, the safe choice gets focus first. */}
        <button type="button" className="btn-secondary" disabled={busy} autoFocus={!children} onClick={onClose}>{cancelLabel}</button>
      </div>
    </Dialog>
  )
}

/** A ⋯ button (named "More") that opens a list of actions. */
export function Menu({ items, toggleClassName = 'inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-surface-muted' }: { items: { label: string; onSelect: () => void }[]; toggleClassName?: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false)
    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [open])

  return (
    <div ref={root} className="relative" onKeyDown={(event) => event.key === 'Escape' && (setOpen(false), toggle.current?.focus())}>
      <button ref={toggle} type="button" aria-label="More" aria-expanded={open} className={toggleClassName} onClick={() => setOpen(!open)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {open && (
        <ul className="absolute right-0 z-10 mt-1 w-56 rounded-2xl bg-surface py-1 text-ink shadow-card ring-1 ring-line">
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center px-4 text-left text-base hover:bg-surface-muted"
                onClick={() => {
                  toggle.current?.focus() // so a dialog opened by the item hands focus back to the menu button
                  setOpen(false)
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
