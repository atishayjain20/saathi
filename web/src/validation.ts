import type { DateFlex } from './api'
import { addDays, daysBetween } from './dates'

/** 10 digits, first digit 6-9 (the +91 prefix is added separately). */
export const isValidIndianMobile = (digits: string) => /^[6-9]\d{9}$/.test(digits)

/** `dob` is a yyyy-mm-dd string, as sent by <input type="date"> and the API. */
export function isAdult(dob: string, today = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false
  const [year, month, day] = dob.split('-').map(Number)
  const eighteenthBirthday = new Date(year + 18, month - 1, day)
  return eighteenthBirthday <= today
}

/** Latest date of birth an 18-year-old can have, for the date input's `max`. */
export function latestAdultDob(today = new Date()) {
  const d = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate())
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Only ever keep the last 4 letters/digits of an ID number: we never collect more. */
export const sanitizeLast4 = (value: string) =>
  value.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase()

export interface TripDraft {
  sourceCityId: number | null
  destCityId: number | null
  dateFrom: string
  dateTo: string
  /** Absent means fixed dates. */
  dateFlex?: DateFlex
}
export type TripErrors = Partial<Record<'source' | 'dest' | 'dateFrom' | 'dateTo', string>>

const MAX_TRIP_DAYS = 30
/** The longest range for any weekend or anytime between. */
export const MAX_FLEX_DAYS = 92
const MAX_DAYS_AHEAD = 365

function validateRoute({ sourceCityId, destCityId, dateFrom, dateTo }: TripDraft, errors: TripErrors) {
  if (sourceCityId === null) errors.source = 'Pick the city you are leaving from.'
  if (destCityId === null) errors.dest = 'Pick the city you are going to.'
  else if (destCityId === sourceCityId) errors.dest = 'The two cities must be different.'
  if (!dateFrom) errors.dateFrom = 'Enter the start date.'
  if (!dateTo) errors.dateTo = 'Enter the end date.'
  else if (dateFrom && daysBetween(dateFrom, dateTo) < 0) errors.dateTo = 'The end date cannot be before the start date.'
}

/** Rules for posting a trip. `today` is the user's local date (yyyy-mm-dd). */
export function validateTrip(draft: TripDraft, today: string) {
  const errors: TripErrors = {}
  validateRoute(draft, errors)
  if (draft.dateFrom && daysBetween(today, draft.dateFrom) < 0) errors.dateFrom = 'The start date cannot be in the past.'
  const flexible = draft.dateFlex === 'WEEKENDS' || draft.dateFlex === 'ANYTIME'
  const maxDays = flexible ? MAX_FLEX_DAYS : MAX_TRIP_DAYS
  if (!errors.dateTo && draft.dateFrom && draft.dateTo && daysBetween(draft.dateFrom, draft.dateTo) > maxDays) {
    errors.dateTo = flexible ? `Pick a range of at most ${MAX_FLEX_DAYS} days.` : `A trip can last at most ${MAX_TRIP_DAYS} days.`
  }
  const latest = addDays(today, MAX_DAYS_AHEAD)
  if (draft.dateFrom && daysBetween(latest, draft.dateFrom) > 0) errors.dateFrom = 'The start date can be at most a year from today.'
  if (!errors.dateTo && draft.dateTo && daysBetween(latest, draft.dateTo) > 0) errors.dateTo = 'The end date can be at most a year from today.'
  return errors
}
