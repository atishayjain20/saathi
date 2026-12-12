import { useId, useLayoutEffect, useState, type ReactNode } from 'react'

export const nameOrFallback = (name: string | null) => name ?? 'Unnamed user'

export function LoadFailed({ messages, onRetry }: { messages: string[]; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-3">
      {messages.map((message) => <p key={message} className="error">{message}</p>)}
      <button type="button" className="btn-secondary" onClick={onRetry}>Try again</button>
    </div>
  )
}

export function Avatar({ url, name }: { url: string | null; name: string | null }) {
  const shown = nameOrFallback(name)
  return url ? (
    <img src={url} alt={`Photo of ${shown}`} className="size-16 shrink-0 rounded-full bg-stone-200 object-cover" />
  ) : (
    <div aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center rounded-full bg-stone-200 text-xl font-semibold text-stone-700">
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
      <h2 id={headingId} tabIndex={-1} className="text-lg font-semibold">{heading}</h2>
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
