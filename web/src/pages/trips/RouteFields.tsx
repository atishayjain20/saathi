import CityPicker from '../../CityPicker'
import type { City, LookingFor } from '../../api'
import { LOOKING_FOR } from '../../labels'
import type { TripErrors } from '../../validation'

export interface Route {
  source: City | null
  dest: City | null
  dateFrom: string
  dateTo: string
  lookingFor: LookingFor
}
export const emptyRoute: Route = { source: null, dest: null, dateFrom: '', dateTo: '', lookingFor: 'ANY' }

// Order of the fields in the form; each key is also the id of the element to focus.
const FIELD_ORDER = ['source', 'dest', 'dateFrom', 'dateTo'] as const

export function focusFirstInvalid(errors: TripErrors) {
  const first = FIELD_ORDER.find((field) => errors[field])
  if (first) document.getElementById(first)?.focus()
}

interface Props {
  route: Route
  onChange: (route: Route) => void
  errors: TripErrors
  /** Earliest date the date pickers offer (posting a trip cannot start in the past). */
  minDate?: string
  /** Latest date the date pickers offer. */
  maxDate?: string
}

/** The fields a trip and a search have in common. */
export function RouteFields({ route, onChange, errors, minDate, maxDate }: Props) {
  const error = (field: keyof TripErrors) => errors[field] && <p id={`${field}-error`} className="error">{errors[field]}</p>
  const describedBy = (field: keyof TripErrors) => (errors[field] ? `${field}-error` : undefined)

  return (
    <>
      <div>
        <label htmlFor="source" className="label">Leaving from</label>
        <CityPicker id="source" value={route.source} onChange={(source) => onChange({ ...route, source })} describedBy={describedBy('source')} invalid={!!errors.source} />
        {error('source')}
      </div>
      <div>
        <label htmlFor="dest" className="label">Going to</label>
        <CityPicker id="dest" value={route.dest} onChange={(dest) => onChange({ ...route, dest })} describedBy={describedBy('dest')} invalid={!!errors.dest} />
        {error('dest')}
      </div>
      <div>
        <label htmlFor="dateFrom" className="label">Start date</label>
        <input id="dateFrom" className="field" type="date" min={minDate} max={maxDate} value={route.dateFrom} onChange={(e) => onChange({ ...route, dateFrom: e.target.value })} aria-describedby={describedBy('dateFrom')} aria-invalid={!!errors.dateFrom || undefined} />
        {error('dateFrom')}
      </div>
      <div>
        <label htmlFor="dateTo" className="label">End date</label>
        <input id="dateTo" className="field" type="date" min={route.dateFrom || minDate} max={maxDate} value={route.dateTo} onChange={(e) => onChange({ ...route, dateTo: e.target.value })} aria-describedby={describedBy('dateTo')} aria-invalid={!!errors.dateTo || undefined} />
        {error('dateTo')}
      </div>
      <div>
        <label htmlFor="lookingFor" className="label">Looking for</label>
        <select id="lookingFor" className="field" value={route.lookingFor} onChange={(e) => onChange({ ...route, lookingFor: e.target.value as LookingFor })}>
          {LOOKING_FOR.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
    </>
  )
}
