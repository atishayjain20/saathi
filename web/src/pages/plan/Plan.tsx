import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { api, ApiError, errorMessages, type DateFlex, type Plan, type PlanItem } from '../../api'
import { ErrorList, LoadFailed, Loading } from '../../components'
import { addDays, formatDate } from '../../dates'
import { useSocketEvent } from '../../realtime'

// The server enforces the same limits (design section 1); these copies only warn before a request is wasted.
const MAX_ITEMS = 200
const MAX_PER_DAY = 20
const MAX_TEXT = 200
const MAX_DAY = 30
// One fast editor sends many events; reload once, a second after the last one.
const RELOAD_DELAY_MS = 1000
const ITEM_DELETED = 'This item was deleted'
const DAYS = Array.from({ length: MAX_DAY }, (_, i) => i + 1)

export type Tab = 'chat' | 'plan' | 'kharcha' | 'album'
const TAB_LABELS: Record<Tab, string> = { chat: 'Chat', plan: 'Plan', kharcha: 'Kharcha', album: 'Album' }

export function ChatTabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  return (
    <div role="tablist" aria-label="Chat, plan, Kharcha and Album" className="-mx-5 flex shrink-0 border-b border-line bg-surface px-5">
      {(['chat', 'plan', 'kharcha', 'album'] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`chat-tab-${id}`}
          aria-selected={tab === id}
          aria-controls="chat-tabpanel"
          className={`min-h-11 flex-1 border-b-[3px] px-4 font-bold ${tab === id ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'}`}
          onClick={() => onTab(id)}
        >
          {TAB_LABELS[id]}
        </button>
      ))}
    </div>
  )
}

export function TabPanel({ tab, children }: { tab: Tab; children: ReactNode }) {
  return <div role="tabpanel" id="chat-tabpanel" aria-labelledby={`chat-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">{children}</div>
}

interface Person {
  id: string
  name: string
}
/** Where the one open form is: editing an item, or adding an entry on a day (`from` is the control to focus on Cancel). */
type Open = { id: string } | { day: number; from: string }

const focusOf = (key: string) => `[data-focus="${key}"]`
const byTime = (a: PlanItem, b: PlanItem) => (a.time ?? '').localeCompare(b.time ?? '') || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

/** A form with its Save and Cancel buttons. `save` and `remove` answer with the error messages to show (none on success). */
function PlanForm({ label, submitLabel, canSubmit, save, remove, onCancel, children }: { label: string; submitLabel: string; canSubmit: boolean; save: () => Promise<string[]>; remove?: () => Promise<string[]>; onCancel?: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  async function run(action: () => Promise<string[]>) {
    setBusy(true)
    setErrors([])
    setErrors(await action())
    setBusy(false)
  }

  return (
    <form
      aria-label={label}
      className="space-y-3 rounded-2xl border border-line bg-surface p-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (!busy && canSubmit) run(save)
      }}
    >
      {children}
      <ErrorList messages={errors} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-sm" disabled={busy || !canSubmit}>{busy ? 'Saving…' : submitLabel}</button>
        {remove && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(remove)}>Delete</button>}
        {onCancel && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

function TextField({ label, value, onChange, type = 'text', counter = true, autoFocus, inputRef }: { label: string; value: string; onChange: (value: string) => void; type?: 'text' | 'time'; counter?: boolean; autoFocus?: boolean; inputRef?: Ref<HTMLInputElement> }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} ref={inputRef} type={type} className="field" value={value} maxLength={type === 'text' ? MAX_TEXT : undefined} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
      {counter && <p className="hint">{value.length}/{MAX_TEXT}</p>}
    </div>
  )
}

type Body = Record<string, unknown>

function ChecklistForm({ item, people, disabled, label, textLabel, onSave, onDelete, onCancel }: { item?: PlanItem; people: Person[]; disabled?: boolean; label: string; textLabel: string; onSave: (body: Body) => Promise<string[]>; onDelete?: () => Promise<string[]>; onCancel?: () => void }) {
  const [text, setText] = useState(item?.text ?? '')
  const [assignee, setAssignee] = useState(item?.assigneeId ?? '')
  const assigneeId = useId()
  const box = useRef<HTMLInputElement>(null)
  const trimmed = text.trim()

  async function save() {
    // Edit sends only what changed, so a tick by someone else on the same item is not overwritten.
    const changes: Body = {}
    if (item) {
      if (trimmed !== item.text) changes.text = trimmed
      if (assignee !== (item.assigneeId ?? '')) changes.assigneeId = assignee || null
    }
    const errors = await onSave(item ? changes : { kind: 'CHECKLIST', text: trimmed, ...(assignee && { assigneeId: assignee }) })
    if (!item && errors.length === 0) {
      setText('')
      setAssignee('')
      box.current?.focus()
    }
    return errors
  }

  return (
    <PlanForm label={label} submitLabel={item ? 'Save' : 'Add'} canSubmit={trimmed !== '' && !disabled} save={save} remove={onDelete} onCancel={onCancel}>
      <TextField label={textLabel} value={text} onChange={setText} autoFocus={!!item} inputRef={box} />
      <div>
        <label htmlFor={assigneeId} className="label">Assigned to</label>
        <select id={assigneeId} className="field" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">Nobody</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </div>
    </PlanForm>
  )
}

function ItineraryForm({ item, day: startDay, counts, label, onSave, onDelete, onCancel }: { item?: PlanItem; day: number; counts: Map<number, number>; label: string; onSave: (body: Body) => Promise<string[]>; onDelete?: () => Promise<string[]>; onCancel: () => void }) {
  const [text, setText] = useState(item?.text ?? '')
  const [time, setTime] = useState(item?.time ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [day, setDay] = useState(startDay)
  const dayId = useId()
  const trimmed = text.trim()

  function save() {
    if (!item) return onSave({ kind: 'ITINERARY', text: trimmed, day, ...(time && { time }), ...(note.trim() && { note: note.trim() }) })
    const changes: Body = {}
    if (trimmed !== item.text) changes.text = trimmed
    if (time !== (item.time ?? '')) changes.time = time || null
    if (note.trim() !== (item.note ?? '')) changes.note = note.trim() || null
    if (day !== item.day) changes.day = day
    return onSave(changes)
  }

  return (
    <PlanForm label={label} submitLabel={item ? 'Save' : 'Add'} canSubmit={trimmed !== ''} save={save} remove={onDelete} onCancel={onCancel}>
      <TextField label="Entry" value={text} onChange={setText} autoFocus />
      <TextField label="Time (optional)" type="time" value={time} onChange={setTime} counter={false} />
      <TextField label="Place or note (optional)" value={note} onChange={setNote} />
      <div>
        <label htmlFor={dayId} className="label">Day</label>
        <select id={dayId} className="field" value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {DAYS.map((d) => {
            const full = d !== item?.day && (counts.get(d) ?? 0) >= MAX_PER_DAY
            return <option key={d} value={d} disabled={full}>{`Day ${d}${full ? ' (full)' : ''}`}</option>
          })}
        </select>
      </div>
    </PlanForm>
  )
}

/**
 * The shared plan of one match (`kind` "request", `id` the request) or one group (`kind` "group", `id` the trip):
 * a checklist and a day-by-day itinerary in one scrolling column. Edits wait for the server; a plan-updated event
 * reloads the whole plan, so the screen always ends at the server's state.
 */
export function PlanPanel({ kind, id, people, trip }: { kind: 'request' | 'group'; id: string; people: Person[]; trip: { dateFrom: string; dateFlex: DateFlex } }) {
  const path = `${kind === 'group' ? '/groups' : '/requests'}/${id}/plan`
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loadError, setLoadError] = useState<string[]>([])
  const [gone, setGone] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState<string[]>([])
  const [open, setOpen] = useState<Open | null>(null)
  const latestLoad = useRef(0)
  const loaded = useRef(false)
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const root = useRef<HTMLDivElement>(null)
  const focusNext = useRef<string | null>(null)
  const heading = useId()
  const names = new Map(people.map((person) => [person.id, person.name]))

  const load = useCallback(() => {
    const mine = ++latestLoad.current
    return api<Plan>(path).then(
      (data) => {
        if (mine !== latestLoad.current) return // a newer load started: this answer is old
        loaded.current = true
        setPlan(data)
        setLoadError([])
        setGone(false)
      },
      (error) => {
        if (mine !== latestLoad.current) return
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setGone(true)
        else if (!loaded.current) setLoadError(errorMessages(error)) // later failures are quiet: what is on screen stays
      },
    )
  }, [path])

  useEffect(() => {
    const loads = latestLoad // a counter, not a DOM node
    load()
    return () => {
      clearTimeout(reloadTimer.current)
      loads.current++ // a late answer belongs to a screen that is gone
    }
  }, [load, attempt])

  const reloadSoon = () => {
    clearTimeout(reloadTimer.current)
    reloadTimer.current = setTimeout(load, RELOAD_DELAY_MS)
  }
  useSocketEvent('plan-updated', (event) => (kind === 'group' ? event.tripId : event.requestId) === id && reloadSoon())
  // A cancelled match, a group that ended, or a member who left changes what this person may do or see.
  useSocketEvent('request-updated', (event) => kind === 'request' && event.requestId === id && reloadSoon())
  useSocketEvent('group-updated', (event) => kind === 'group' && event.tripId === id && reloadSoon())
  useSocketEvent('reconnected', () => void load())

  // Hand focus to the control a closed form or a deleted row leaves behind.
  useEffect(() => {
    if (!focusNext.current) return
    root.current?.querySelector<HTMLElement>(focusNext.current)?.focus()
    focusNext.current = null
  })

  const upsert = (item: PlanItem) => setPlan((p) => p && { ...p, items: p.items.some((i) => i.id === item.id) ? p.items.map((i) => (i.id === item.id ? item : i)) : [...p.items, item] })
  const dropItem = (itemId: string) => setPlan((p) => p && { ...p, items: p.items.filter((i) => i.id !== itemId) })

  /** The messages to show after a failed write. An item deleted by someone else leaves the list; a refused plan is read again to learn why (gone, or read-only). */
  function failed(error: unknown, itemId?: string) {
    const messages = errorMessages(error)
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      if (itemId && messages.includes(ITEM_DELETED)) {
        dropItem(itemId)
        setOpen(null)
        setNotice(messages)
      } else load()
    }
    return messages
  }
  async function write(action: () => Promise<void>, itemId?: string) {
    setNotice([])
    try {
      await action()
      return []
    } catch (error) {
      return failed(error, itemId)
    }
  }
  const create = (body: Body) =>
    write(async () => {
      const created = await api<PlanItem>(path, { method: 'POST', body })
      upsert(created)
      if (created.kind === 'ITINERARY') {
        focusNext.current = focusOf(created.id)
        setOpen(null)
      }
    })
  const update = (item: PlanItem, changes: Body) =>
    write(async () => {
      if (Object.keys(changes).length > 0) upsert(await api<PlanItem>(`${path}/${item.id}`, { method: 'PATCH', body: changes }))
      focusNext.current = focusOf(item.id)
      setOpen(null)
    }, item.id)
  const destroy = (item: PlanItem) =>
    write(async () => {
      await api(`${path}/${item.id}`, { method: 'DELETE' })
      dropItem(item.id)
      focusNext.current = focusOf(item.kind === 'CHECKLIST' ? 'checklist' : 'itinerary')
      setOpen(null)
    }, item.id)
  const cancel = (focus: string) => () => {
    focusNext.current = focusOf(focus)
    setOpen(null)
  }
  async function tick(item: PlanItem, done: boolean) {
    setNotice([])
    upsert({ ...item, done }) // show it at once; put it back if the server refuses
    try {
      upsert(await api<PlanItem>(`${path}/${item.id}`, { method: 'PATCH', body: { done } }))
    } catch (error) {
      upsert(item)
      setNotice(failed(error, item.id))
    }
  }

  if (gone) return <p role="alert" className="mt-4 rounded-2xl bg-surface-muted p-4 text-center font-medium">This plan is no longer available.</p>
  if (loadError.length > 0 && !plan) return <div className="py-3"><LoadFailed messages={loadError} onRetry={() => (setLoadError([]), setAttempt((n) => n + 1))} /></div>
  if (!plan) return <div className="py-3"><Loading rows={3} className="h-10 w-3/4" /></div>

  const { items, readOnly } = plan
  const full = items.length >= MAX_ITEMS
  const checklist = items.filter((item) => item.kind === 'CHECKLIST')
  const entries = items.filter((item) => item.kind === 'ITINERARY').sort(byTime)
  const counts = new Map<number, number>()
  for (const entry of entries) counts.set(entry.day!, (counts.get(entry.day!) ?? 0) + 1)
  const addingDay = open && 'day' in open ? open.day : null
  const days = [...new Set([...counts.keys(), ...(addingDay ? [addingDay] : [])])].sort((a, b) => a - b)
  const nextDay = (days[days.length - 1] ?? 0) + 1
  const dayLabel = (day: number) => `Day ${day}${trip.dateFlex === 'FIXED' ? ` · ${formatDate(addDays(trip.dateFrom, day - 1))}` : ''}`

  return (
    <div ref={root} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
      {readOnly && <p className="mb-4 rounded-2xl bg-surface-muted p-3 text-sm font-medium">This plan is read-only because the {kind === 'group' ? 'group' : 'match'} ended.</p>}
      {full && !readOnly && <p className="mb-4 rounded-2xl bg-warn-soft p-3 text-sm font-medium">This plan is full ({MAX_ITEMS} items).</p>}
      <ErrorList messages={notice} />

      <section aria-labelledby={`${heading}-checklist`}>
        <h2 id={`${heading}-checklist`} data-focus="checklist" tabIndex={-1} className="mb-1 text-lg font-bold">Checklist</h2>
        {checklist.length === 0 ? (
          <p className="py-2 text-muted">Nothing on the list yet.</p>
        ) : (
          <ul aria-label="Checklist">
            {checklist.map((item) => {
              const name = item.assigneeId ? names.get(item.assigneeId) : undefined
              return (
                <li key={item.id} className="border-b border-line last:border-b-0">
                  {open && 'id' in open && open.id === item.id ? (
                    <div className="py-2"><ChecklistForm item={item} people={people} label="Edit item" textLabel="Item" onSave={(changes) => update(item, changes)} onDelete={() => destroy(item)} onCancel={cancel(item.id)} /></div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <label className="inline-flex size-11 shrink-0 items-center justify-center">
                        <input type="checkbox" className="size-5 accent-primary" aria-label={item.text} checked={item.done} disabled={readOnly} onChange={(e) => tick(item, e.target.checked)} />
                      </label>
                      {readOnly ? (
                        <span className={`min-w-0 grow py-2 break-words whitespace-pre-wrap ${item.done ? 'text-muted line-through' : ''}`}>{item.text}</span>
                      ) : (
                        <button type="button" data-focus={item.id} className={`min-h-11 min-w-0 grow py-2 text-left break-words whitespace-pre-wrap ${item.done ? 'text-muted line-through' : ''}`} onClick={() => (setNotice([]), setOpen({ id: item.id }))}>
                          {item.text}<span className="sr-only">, edit</span>
                        </button>
                      )}
                      {name && <span className="chip shrink-0"><span className="sr-only">Assigned to </span>{name}</span>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {!readOnly && <div className="mt-2"><ChecklistForm people={people} disabled={full} label="Add checklist item" textLabel="Add an item" onSave={create} /></div>}
      </section>

      <section aria-labelledby={`${heading}-itinerary`} className="mt-8">
        <h2 id={`${heading}-itinerary`} data-focus="itinerary" tabIndex={-1} className="mb-1 text-lg font-bold">Itinerary</h2>
        {days.length === 0 && <p className="py-2 text-muted">No days planned yet.</p>}
        {days.map((day) => {
          const dayFull = (counts.get(day) ?? 0) >= MAX_PER_DAY
          return (
            <section key={day} aria-labelledby={`${heading}-day-${day}`} className="mt-4">
              <h3 id={`${heading}-day-${day}`} className="font-bold">{dayLabel(day)}</h3>
              <ul>
                {entries.filter((entry) => entry.day === day).map((entry) => {
                  const content = (
                    <>
                      <span className="w-12 shrink-0 font-semibold tabular-nums">{entry.time}</span>{' '}
                      <span className="min-w-0 grow">
                        <span className="block break-words whitespace-pre-wrap">{entry.text}</span>
                        {entry.note && <span className="block text-sm break-words whitespace-pre-wrap text-muted">{entry.note}</span>}
                      </span>
                    </>
                  )
                  return (
                    <li key={entry.id} className="border-b border-line last:border-b-0">
                      {open && 'id' in open && open.id === entry.id ? (
                        <div className="py-2"><ItineraryForm item={entry} day={day} counts={counts} label="Edit entry" onSave={(changes) => update(entry, changes)} onDelete={() => destroy(entry)} onCancel={cancel(entry.id)} /></div>
                      ) : readOnly ? (
                        <div className="flex gap-2 py-2">{content}</div>
                      ) : (
                        <button type="button" data-focus={entry.id} className="flex min-h-11 w-full gap-2 py-2 text-left" onClick={() => (setNotice([]), setOpen({ id: entry.id }))}>
                          {content}<span className="sr-only">, edit</span>
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {!readOnly && addingDay === day && (
                <div className="mt-2"><ItineraryForm day={day} counts={counts} label="Add entry" onSave={create} onCancel={cancel((open as { from: string }).from)} /></div>
              )}
              {!readOnly && addingDay !== day && (
                <>
                  {dayFull && <p className="text-sm text-muted">Day {day} is full ({MAX_PER_DAY} entries).</p>}
                  <button type="button" data-focus={`add-entry-${day}`} aria-label={`Add entry to Day ${day}`} className="inline-flex min-h-11 items-center font-bold text-link underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline" disabled={dayFull || full} onClick={() => (setNotice([]), setOpen({ day, from: `add-entry-${day}` }))}>Add entry</button>
                </>
              )}
            </section>
          )
        })}
        {!readOnly && (addingDay === null || counts.has(addingDay)) && nextDay <= MAX_DAY && (
          <button type="button" data-focus="add-day" className="btn-secondary btn-sm mt-4" disabled={full} onClick={() => (setNotice([]), setOpen({ day: nextDay, from: 'add-day' }))}>Add day</button>
        )}
      </section>
    </div>
  )
}
