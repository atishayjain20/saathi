import CityPicker from '../../CityPicker'
import { AlertIcon } from '../../components'
import type { City, DateFlex, LookingFor } from '../../api'
import { MAX_FLEX_DAYS, type TripErrors } from '../../validation'

export interface Route {
  source: City | null
  dest: City | null
  dateFrom: string
  dateTo: string
  /** The dates a weekend trip is open until: today plus this many months. The dates themselves are worked out when posting. */
  weekendMonths: 1 | 2 | 3
  dateFlex: DateFlex
  /** Also show this trip to people going to places within 50 km of the destination, and theirs to me. */
  includeNearby: boolean
  lookingFor: LookingFor
}
export const emptyRoute: Route = { source: null, dest: null, dateFrom: '', dateTo: '', weekendMonths: 1, dateFlex: 'FIXED', includeNearby: true, lookingFor: 'ANY' }

const DATE_TYPES: { value: DateFlex; label: string }[] = [
  { value: 'FIXED', label: 'Fixed dates' },
  { value: 'WEEKENDS', label: 'Any weekend' },
  { value: 'ANYTIME', label: 'Anytime between' },
]
const WEEKEND_MONTHS = [{ value: 1, label: '1 month' }, { value: 2, label: '2 months' }, { value: 3, label: '3 months' }] as const

/** A pill-shaped radio: the same look as the travel mode choices. */
function Choice({ name, label, checked, onChange }: { name: string; label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="choice">
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onChange} />
      {checked && <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>}
      {label}
    </label>
  )
}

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
  const anytime = route.dateFlex === 'ANYTIME'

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
        <div>
          <label className="flex min-h-11 items-center justify-between gap-4 font-semibold">
            Also show trips to places within 50 km
            <input type="checkbox" role="switch" className="size-6 shrink-0 accent-primary" checked={route.includeNearby} aria-describedby="nearby-hint" onChange={(e) => onChange({ ...route, includeNearby: e.target.checked })} />
          </label>
          <p id="nearby-hint" className="hint">e.g. Kullu or Kasol for a Manali trip</p>
        </div>
      </section>
      <section aria-labelledby="when-heading" className="space-y-4 border-t border-line pt-6">
        <h2 id="when-heading" className="text-xl font-bold">When</h2>
        <div role="radiogroup" aria-labelledby="date-type-label">
          <p id="date-type-label" className="label">Dates</p>
          <div className="flex flex-wrap gap-2">
            {DATE_TYPES.map(({ value, label }) => <Choice key={value} name="dateFlex" label={label} checked={route.dateFlex === value} onChange={() => onChange({ ...route, dateFlex: value })} />)}
          </div>
        </div>
        {route.dateFlex === 'WEEKENDS' && (
          <div role="radiogroup" aria-labelledby="weekend-months-label">
            <p id="weekend-months-label" className="label">Any weekend in the next</p>
            <div className="flex flex-wrap gap-2">
              {WEEKEND_MONTHS.map(({ value, label }) => <Choice key={value} name="weekendMonths" label={label} checked={route.weekendMonths === value} onChange={() => onChange({ ...route, weekendMonths: value })} />)}
            </div>
          </div>
        )}
        {route.dateFlex !== 'WEEKENDS' && (
          <div className="grid grid-cols-2 gap-3 max-[359px]:grid-cols-1">
            <div>
              <label htmlFor="dateFrom" className="label">{anytime ? 'From' : 'Start date'}</label>
              <input id="dateFrom" className="field" type="date" min={minDate} max={maxDate} value={route.dateFrom} onChange={(e) => onChange({ ...route, dateFrom: e.target.value })} aria-describedby={describedBy('dateFrom')} aria-invalid={!!errors.dateFrom || undefined} />
              {error('dateFrom')}
            </div>
            <div>
              <label htmlFor="dateTo" className="label">{anytime ? 'To' : 'End date'}</label>
              <input id="dateTo" className="field" type="date" min={route.dateFrom || minDate} max={maxDate} value={route.dateTo} onChange={(e) => onChange({ ...route, dateTo: e.target.value })} aria-describedby={describedBy('dateTo')} aria-invalid={!!errors.dateTo || undefined} />
              {error('dateTo')}
            </div>
          </div>
        )}
        {route.dateFlex !== 'FIXED' && <p className="hint">{anytime && `Up to ${MAX_FLEX_DAYS} days. `}You settle the exact dates in chat after you match.</p>}
      </section>
    </>
  )
}
