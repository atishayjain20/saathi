import type { DateFlex } from './api'

// Date-only values are yyyy-mm-dd strings. They are never taken from a local Date via toISOString() or
// `new Date('yyyy-mm-dd')`, which work in UTC and shift the day for users in India (UTC+5:30).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const parts = (date: string) => date.slice(0, 10).split('-').map(Number) // also accepts "2027-01-20T00:00:00.000Z"

/** Today's date in India (the server counts days in India time too), whatever the browser's time zone. */
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) // en-CA prints yyyy-mm-dd

/** A trip people can still match on: not closed and not over (the server counts the last day as open). */
export const isOpenTrip = (trip: { status: string; dateTo: string }) => trip.status === 'OPEN' && trip.dateTo.slice(0, 10) >= todayIST()

/** `date` plus `days` calendar days. */
export function addDays(date: string, days: number) {
  const [year, month, day] = parts(date)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** `date` plus `months` calendar months; a day past the end of the month stops at its last day (31 Jan + 1 month = 28 Feb). */
export function addMonths(date: string, months: number) {
  const [year, month, day] = parts(date)
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/** "2027-01-20" -> "20 Jan 2027". */
export function formatDate(date: string) {
  const [year, month, day] = parts(date)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

/** Whole days from `from` to `to`; Date.UTC avoids daylight-saving surprises. */
export function daysBetween(from: string, to: string) {
  const [fromYear, fromMonth, fromDay] = parts(from)
  const [toYear, toMonth, toDay] = parts(to)
  return Math.round((Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / 86_400_000)
}

/** A tight range for small spaces: "20–24 Jan 2027"; both ends in full when the month or year differs. */
export function formatDateRangeShort(from: string, to: string) {
  const [fromYear, fromMonth, fromDay] = parts(from)
  const [toYear, toMonth, toDay] = parts(to)
  if (from.slice(0, 10) === to.slice(0, 10)) return formatDate(from)
  if (fromYear === toYear && fromMonth === toMonth) return `${fromDay}–${toDay} ${MONTHS[fromMonth - 1]} ${fromYear}`
  return `${formatDate(from)} – ${formatDate(to)}`
}

const dayAndMonth = (date: string) => `${parts(date)[2]} ${MONTHS[parts(date)[1] - 1]}`

/** The one way every screen writes a trip's dates. Flexible dates read as a label; `long` only changes fixed dates. */
export function formatTripDates({ dateFrom, dateTo, dateFlex }: { dateFrom: string; dateTo: string; dateFlex: DateFlex }, style: 'short' | 'long' = 'short') {
  if (dateFlex === 'WEEKENDS') return `Any weekend · till ${dayAndMonth(dateTo)}`
  if (dateFlex === 'ANYTIME') return `Anytime · ${dayAndMonth(dateFrom)} – ${dayAndMonth(dateTo)}`
  return style === 'long' ? `${formatDate(dateFrom)} to ${formatDate(dateTo)}` : formatDateRangeShort(dateFrom, dateTo)
}

/** For timestamps such as "submitted at": local date and time. */
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** The clock time of a message in the reader's time zone: "09:30". */
export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The day of a message in the reader's time zone: "5 Jan 2027". Equal text means the same day. */
export const formatDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** Whole years from a yyyy-mm-dd birth date to `today` (the India day by default). */
export function ageFrom(dob: string, today = todayIST()) {
  const [birthYear, birthMonth, birthDay] = parts(dob)
  const [year, month, day] = parts(today)
  return year - birthYear - (month < birthMonth || (month === birthMonth && day < birthDay) ? 1 : 0)
}
