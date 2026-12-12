import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, errorMessages, type TripMode } from '../../api'
import { addDays, todayIST } from '../../dates'
import { TRIP_MODES } from '../../labels'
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
      <form onSubmit={post} noValidate className="mt-5 space-y-5">
        <RouteFields route={route} onChange={setRoute} errors={errors} minDate={today} maxDate={addDays(today, 365)} />
        <div>
          <label htmlFor="mode" className="label">Travel mode</label>
          <select id="mode" className="field" value={mode} onChange={(e) => setMode(e.target.value as TripMode)}>
            {TRIP_MODES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="note" className="label">Note (optional)</label>
          <textarea id="note" className="field" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="note-count" />
          <p id="note-count" className="hint text-right">{`${note.length} / ${NOTE_MAX}`}</p>
        </div>
        {formErrors.length > 0 && <div role="alert" className="error">{formErrors.map((message) => <p key={message}>{message}</p>)}</div>}
        <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Posting…' : 'Post trip'}</button>
      </form>
    </div>
  )
}
