import CityPicker from '../../CityPicker'
import { AlertIcon } from '../../components'
import type { City, LookingFor } from '../../api'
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

/** The "Where" and "When" sections of the trip form: cities and dates. */
export function RouteFields({ route, onChange, errors, minDate, maxDate }: Props) {
  const error = (field: keyof TripErrors) => errors[field] && <p id={`${field}-error`} className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{errors[field]}</p>
  const describedBy = (field: keyof TripErrors) => (errors[field] ? `${field}-error` : undefined)

  return (
    <>
      <section aria-labelledby="where-heading" className="space-y-4">
        <h2 id="where-heading" className="text-xl font-bold">Where</h2>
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
      </section>
      <section aria-labelledby="when-heading" className="space-y-4 border-t border-line pt-6">
        <h2 id="when-heading" className="text-xl font-bold">When</h2>
        <div className="grid grid-cols-2 gap-3 max-[359px]:grid-cols-1">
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
        </div>
      </section>
    </>
  )
}
