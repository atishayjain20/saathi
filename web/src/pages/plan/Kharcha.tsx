import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, ApiError, errorMessages, type Kharcha } from '../../api'
import { useAuth } from '../../auth'
import { ErrorList, LoadFailed, Loading } from '../../components'
import { useSocketEvent } from '../../realtime'

// The server enforces the same limits; these copies only warn before a request is wasted.
const MAX_DESCRIPTION = 80
const MAX_PAISE = 10_000_000 // ₹1,00,000
const AMOUNT = /^\d{1,6}(\.\d{1,2})?$/
// One fast editor sends many events; reload once, a second after the last one.
const RELOAD_DELAY_MS = 1000

type Expense = Kharcha['expenses'][number]
type Person = Kharcha['people'][number]

/** "1,200.5" becomes 120050. String maths, because a float cannot hold 0.29 exactly. Null when it is not an amount. */
export function toPaise(text: string): number | null {
  const clean = text.replace(/,/g, '').trim()
  if (!AMOUNT.test(clean)) return null
  const [rupees, fraction = ''] = clean.split('.')
  const paise = Number(rupees + fraction.padEnd(2, '0'))
  return paise > 0 && paise <= MAX_PAISE ? paise : null
}

const plainRupees = (paise: number) => `${Math.trunc(paise / 100)}.${String(paise % 100).padStart(2, '0')}`
const rupees = (paise: number) => `₹${Math.trunc(Math.abs(paise) / 100).toLocaleString('en-IN')}.${String(Math.abs(paise) % 100).padStart(2, '0')}`

/** The add form (no `expense`) and the edit form. `save` and `remove` answer with the error messages to show (none on success). */
function ExpenseForm({ expense, people, nameOf, label, save, remove, onCancel }: { expense?: Expense; people: Person[]; nameOf: (id: string) => string; label: string; save: (body: Record<string, unknown>) => Promise<string[]>; remove?: () => Promise<string[]>; onCancel?: () => void }) {
  const [description, setDescription] = useState(expense?.description ?? '')
  const [amount, setAmount] = useState(expense ? plainRupees(expense.amountPaise) : '')
  // Edit starts from the saved sharers, so someone who joins while the form is open is not added. Add remembers who was
  // unticked, so someone who joins while it is open starts ticked. `marks` is the ticked set for edit, the unticked set for add.
  const [marks, setMarks] = useState(() => new Set(expense?.sharerIds))
  const isTicked = (userId: string) => marks.has(userId) === !!expense
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const descriptionId = useId()
  const amountId = useId()
  const box = useRef<HTMLInputElement>(null)
  const paise = toPaise(amount)
  const sharerIds = people.filter((p) => isTicked(p.id)).map((p) => p.id)
  const canSubmit = description.trim() !== '' && paise !== null && sharerIds.length > 0

  async function run(action: () => Promise<string[]>) {
    setBusy(true)
    setErrors([])
    setErrors(await action())
    setBusy(false)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !canSubmit) return
    await run(async () => {
      const messages = await save({ description: description.trim(), amountPaise: paise, sharerIds })
      if (!expense && messages.length === 0) {
        setDescription('')
        setAmount('')
        box.current?.focus()
      }
      return messages
    })
  }

  return (
    <form aria-label={label} className="space-y-3 rounded-2xl border border-line bg-surface p-3" onSubmit={submit}>
      <div>
        <label htmlFor={descriptionId} className="label">Description</label>
        <input id={descriptionId} ref={box} className="field" value={description} maxLength={MAX_DESCRIPTION} autoFocus={!!expense} onChange={(e) => setDescription(e.target.value)} />
        <p className="hint">{description.length}/{MAX_DESCRIPTION}</p>
      </div>
      <div>
        <label htmlFor={amountId} className="label">Amount ₹</label>
        <input id={amountId} className="field" type="text" inputMode="decimal" autoComplete="off" aria-describedby={amount && paise === null ? `${amountId}-hint` : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} />
        {amount && paise === null && <p id={`${amountId}-hint`} className="hint">Enter an amount like 450 or 450.50, up to ₹1,00,000.</p>}
      </div>
      <fieldset>
        <legend className="label">Split between</legend>
        {people.map((person) => (
          <label key={person.id} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={isTicked(person.id)}
              onChange={() => setMarks((set) => { const next = new Set(set); if (next.has(person.id)) next.delete(person.id); else next.add(person.id); return next })}
            />
            <span className="min-w-0 break-words">{nameOf(person.id)}</span>
          </label>
        ))}
      </fieldset>
      <ErrorList messages={errors} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-sm" disabled={busy || !canSubmit}>{busy ? 'Saving…' : expense ? 'Save' : 'Add expense'}</button>
        {remove && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(remove)}>Delete</button>}
        {onCancel && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

/**
 * Who paid for what in one match (`kind` "request", `id` the request) or one group (`kind` "group", `id` the trip), and
 * who owes whom. The server works out the balances; money moves outside the app and people only mark it Paid here.
 * Every write is followed by a reload, so the screen always ends at the server's state.
 */
export function KharchaPanel({ kind, id }: { kind: 'request' | 'group'; id: string }) {
  const path = `${kind === 'group' ? '/groups' : '/requests'}/${id}/kharcha`
  const { user } = useAuth()
  const me = user?.id
  const [data, setData] = useState<Kharcha | null>(null)
  const [loadError, setLoadError] = useState<string[]>([])
  const [gone, setGone] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const latestLoad = useRef(0)
  const loaded = useRef(false)
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const root = useRef<HTMLDivElement>(null)
  const focusNext = useRef<string | null>(null)
  const heading = useId()

  const load = useCallback(() => {
    const mine = ++latestLoad.current
    return api<Kharcha>(path).then(
      (result) => {
        if (mine !== latestLoad.current) return // a newer load started: this answer is old
        loaded.current = true
        setData(result)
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
  useSocketEvent('kharcha-updated', (event) => (kind === 'group' ? event.tripId : event.requestId) === id && reloadSoon())
  // A cancelled match, a group that ended, or a member who left changes what this person may do or see.
  useSocketEvent('request-updated', (event) => kind === 'request' && event.requestId === id && reloadSoon())
  useSocketEvent('group-updated', (event) => kind === 'group' && event.tripId === id && reloadSoon())
  useSocketEvent('reconnected', () => void load())

  // Hand focus to the control a closed form or a deleted row leaves behind.
  useEffect(() => {
    if (!focusNext.current) return
    root.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`)?.focus()
    focusNext.current = null
  })

  /** Runs a write, then reloads. Answers with the error messages to show (none on success); a refused write reloads to learn why. */
  async function write(action: () => Promise<unknown>) {
    setNotice([])
    try {
      await action()
      await load()
      return []
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) load()
      return errorMessages(error)
    }
  }
  async function guarded(action: () => Promise<unknown>) {
    setBusy(true)
    setNotice(await write(action))
    setBusy(false)
  }
  const closeForm = (focus: string) => {
    focusNext.current = focus
    setEditing(null)
  }
  const add = (body: Record<string, unknown>) => write(() => api(`${path}/expenses`, { method: 'POST', body }))
  const update = (expense: Expense, body: Record<string, unknown>) =>
    write(async () => {
      await api(`${path}/expenses/${expense.id}`, { method: 'PATCH', body })
      closeForm(expense.id)
    })
  const destroy = (expense: Expense) =>
    write(async () => {
      await api(`${path}/expenses/${expense.id}`, { method: 'DELETE' })
      closeForm('expenses')
    })

  if (gone) return <p role="alert" className="mt-4 rounded-2xl bg-surface-muted p-4 text-center font-medium">Kharcha is no longer available.</p>
  if (loadError.length > 0 && !data) return <div className="py-3"><LoadFailed messages={loadError} onRetry={() => (setLoadError([]), setAttempt((n) => n + 1))} /></div>
  if (!data) return <div className="py-3"><Loading rows={3} className="h-10 w-3/4" /></div>

  const { ended, expenses, settlements, suggestions } = data
  const people = data.people.filter((p) => p.current)
  const nameOf = (userId: string) => {
    if (userId === me) return 'You'
    const person = data.people.find((p) => p.id === userId)
    return (!person?.deleted && person?.name) || 'Deleted user'
  }
  const net = data.balances.find((b) => b.userId === me)?.netPaise ?? 0
  const standing = net < 0 ? `You owe ${rupees(net)}` : net > 0 ? `You get back ${rupees(net)}` : "You're settled up"
  const verb = (userId: string, you: string, other: string) => (userId === me ? you : other)

  return (
    <div ref={root} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
      {ended && <p className="mb-4 rounded-2xl bg-surface-muted p-3 text-sm font-medium">The {kind === 'group' ? 'group' : 'match'} ended. Expenses can&apos;t change; you can still mark payments paid.</p>}
      <ErrorList messages={notice} />

      <section aria-labelledby={`${heading}-settle`}>
        <h2 id={`${heading}-settle`} className="mb-1 text-lg font-bold">Settle up</h2>
        {expenses.length === 0 && settlements.length === 0 ? (
          <p className="py-2 text-muted">No expenses yet.</p>
        ) : (
          <>
            <p className="chip my-1 text-base">{standing}</p>
            {suggestions.length === 0 ? (
              <p className="py-2 text-muted">All settled up.</p>
            ) : (
              <ul>
                {suggestions.map((s) => {
                  const sentence = `${nameOf(s.fromUserId)} ${verb(s.fromUserId, 'pay', 'pays')} ${nameOf(s.toUserId)} ${rupees(s.amountPaise)}`
                  return (
                    <li key={`${s.fromUserId}-${s.toUserId}`} className="row justify-between">
                      <span className="min-w-0 break-words">{sentence}</span>
                      {(s.fromUserId === me || s.toUserId === me) && (
                        <button type="button" className="btn-secondary btn-sm shrink-0" disabled={busy} onClick={() => guarded(() => api(`${path}/settlements`, { method: 'POST', body: { fromUserId: s.fromUserId, toUserId: s.toUserId, amountPaise: s.amountPaise } }))}>
                          Paid<span className="sr-only">, {sentence}</span>
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </section>

      <section aria-labelledby={`${heading}-expenses`} className="mt-8">
        <h2 id={`${heading}-expenses`} data-focus="expenses" tabIndex={-1} className="mb-1 text-lg font-bold">Expenses</h2>
        {!ended && <div className="mb-2"><ExpenseForm people={people} nameOf={nameOf} label="Add expense" save={add} /></div>}
        <ul aria-label="Expenses">
          {expenses.map((expense) => {
            const title = expense.description || 'Expense'
            const content = (
              <>
                <span className="block break-words">{title}</span>
                <span className="block text-sm break-words text-muted">{`Paid by ${nameOf(expense.payerId)} · ${rupees(expense.amountPaise)} · split ${expense.sharerIds.length} ways`}</span>
              </>
            )
            return (
              <li key={expense.id} className="border-b border-line last:border-b-0">
                {editing === expense.id ? (
                  <div className="py-2">
                    <ExpenseForm expense={expense} people={data.people.filter((p) => p.current || expense.sharerIds.includes(p.id))} nameOf={nameOf} label="Edit expense" save={(body) => update(expense, body)} remove={() => destroy(expense)} onCancel={() => closeForm(expense.id)} />
                  </div>
                ) : expense.payerId === me && !ended ? (
                  <button type="button" data-focus={expense.id} aria-label={`${title}, edit`} className="min-h-11 w-full py-2 text-left" onClick={() => (setNotice([]), setEditing(expense.id))}>{content}</button>
                ) : (
                  <div className="min-h-11 py-2">{content}</div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      {settlements.length > 0 && (
        <section aria-labelledby={`${heading}-payments`} className="mt-8">
          <h2 id={`${heading}-payments`} className="mb-1 text-lg font-bold">Payments</h2>
          <ul>
            {settlements.map((s) => {
              const sentence = `${nameOf(s.fromUserId)} paid ${nameOf(s.toUserId)} ${rupees(s.amountPaise)}`
              return (
                <li key={s.id} className="row justify-between">
                  <span className="min-w-0 break-words">{sentence}</span>
                  {s.createdById === me && (
                    <button type="button" className="btn-secondary btn-sm shrink-0" disabled={busy} onClick={() => guarded(() => api(`${path}/settlements/${s.id}`, { method: 'DELETE' }))}>
                      Undo<span className="sr-only">, {sentence}</span>
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
