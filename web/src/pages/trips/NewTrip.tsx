import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, errorMessages, type LookingFor, type TripMode } from '../../api'
import { addDays, todayIST } from '../../dates'
import { LOOKING_FOR, TRIP_MODES } from '../../labels'
import { validateTrip } from '../../validation'
import { emptyRoute, focusFirstInvalid, RouteFields } from './RouteFields'

const NOTE_MAX = 500

export default function NewTrip() {
  const navigate = useNavigate()
  const [route, setRoute] = useState(emptyRoute)
  const [mode, setMode] = useState<TripMode>('BUS')
  const [note, setNote] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const today = todayIST()
  const problems = validateTrip({ sourceCityId: route.source?.id ?? null, destCityId: route.dest?.id ?? null, dateFrom: route.dateFrom, dateTo: route.dateTo }, today)
  // Problems show after the first submit and then stay current as the user fixes them.
  const errors = submitted ? problems : {}

  async function post(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    setFormErrors([])
    if (Object.keys(problems).length > 0) {
      focusFirstInvalid(problems)
      return
    }
    setBusy(true)
    try {
      await api('/trips', {
        method: 'POST',
        body: {
          sourceCityId: route.source!.id,
          destCityId: route.dest!.id,
          dateFrom: route.dateFrom,
          dateTo: route.dateTo,
          mode,
          lookingFor: route.lookingFor,
          ...(note.trim() && { note: note.trim() }),
        },
      })
      navigate('/trips')
    } catch (error) {
      setFormErrors(error instanceof ApiError && error.status === 409 ? ['You already have 10 open trips. Close one to post another.'] : errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Post a trip</h1>
      <p className="mt-1 text-stone-700">Travellers going the same way on the same dates can find you.</p>
      <form onSubmit={post} noValidate className="mt-5 space-y-4">
        <RouteFields route={route} onChange={setRoute} errors={errors} minDate={today} maxDate={addDays(today, 365)} />
        <section aria-labelledby="details-heading" className="card space-y-4">
          <h2 id="details-heading" className="text-lg font-semibold">Trip details</h2>
          <fieldset>
            <legend className="label">Travel mode</legend>
            <div className="flex flex-wrap gap-2">
              {TRIP_MODES.map(({ value, label }) => (
                <label key={value} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-stone-500 bg-white px-4 has-checked:border-brand-800 has-checked:bg-brand-800 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-800">
                  <input type="radio" name="mode" value={value} className="sr-only" checked={mode === value} onChange={() => setMode(value)} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="lookingFor" className="label">Looking for</label>
            <select id="lookingFor" className="field" value={route.lookingFor} onChange={(e) => setRoute({ ...route, lookingFor: e.target.value as LookingFor })}>
              {LOOKING_FOR.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="note" className="label">Note (optional)</label>
            <textarea id="note" className="field" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="note-count" />
            <p id="note-count" className="hint text-right">{`${note.length} / ${NOTE_MAX}`}</p>
          </div>
        </section>
        {formErrors.length > 0 && <div role="alert" className="error">{formErrors.map((message) => <p key={message}>{message}</p>)}</div>}
        <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Posting…' : 'Post trip'}</button>
      </form>
    </div>
  )
}
