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
