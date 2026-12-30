import { expect, type Browser, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ADMIN_PHONE, API_URL, MOBILE, WEB_URL } from './env'

// ---------- data ----------

// A real 1x1 PNG: the web app re-encodes uploads in a canvas, so the bytes must decode as an image.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
export const image = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG })

const randomDigits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('')
const randomLetters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')

/** A valid Indian mobile number nobody else in this run uses. */
export const newPhone = (): string => {
  const phone = `+91${6 + Math.floor(Math.random() * 4)}${randomDigits(9)}`
  return phone === ADMIN_PHONE ? newPhone() : phone
}
/** A name that is unique across tests, so admin cards and search results can be found by name. */
export const newName = (first: string) => `${first} ${randomLetters(6)}`

/** A date `days` from today in India (the server's calendar), as YYYY-MM-DD. */
export const dayFromNow = (days: number) => new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10)

// ---------- OTP ----------

const API_LOG = path.resolve(__dirname, '..', '.logs', 'api.log')
const lastUsedCode = new Map<string, string>()

/**
 * The codes are stored hashed, so they are read from the API log (SMS_PROVIDER=console prints `OTP for <phone>: <code>`).
 * Waits for a code different from the last one handed out for this phone, so call it after asking for a new code.
 */
export async function readOtp(phone: string): Promise<string> {
  let code = ''
  await expect
    .poll(
      () => {
        const matches = [...readFileSync(API_LOG, 'utf8').matchAll(new RegExp(`OTP for ${phone.replace('+', '\\+')}: (\\d{6})`, 'g'))]
        code = matches.at(-1)?.[1] ?? ''
        return code !== lastUsedCode.get(phone) ? code : ''
      },
      { message: `a new OTP for ${phone} in the API log` },
    )
    .not.toBe('')
  lastUsedCode.set(phone, code)
  return code
}

// ---------- API (setup only: the flows under test are driven through the UI) ----------

async function call<T = any>(method: string, route: string, options: { token?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(API_URL + route, {
    method,
    headers: {
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route} -> ${response.status} ${text}`)
  return (text ? JSON.parse(text) : undefined) as T
}

export interface Session {
  phone: string
  id: string
  name: string
  accessToken: string
  refreshToken: string
}

export type Gender = 'MALE' | 'FEMALE' | 'OTHER'

// The server only checks the declared type (jpeg, png or webp), so the selfie reuses the PNG bytes declared as JPEG.
async function uploadViaApi(token: string, route: string, contentType: 'image/png' | 'image/jpeg' = 'image/png') {
  const { uploadUrl, key } = await call<{ uploadUrl: string; key: string }>('POST', route, {
    token,
    body: { contentType, contentLength: PNG.length },
  })
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: PNG })
  if (!put.ok) throw new Error(`upload to storage failed: ${put.status}`)
  return key
}

const cityIds = new Map<string, number>()
async function cityId(token: string, name: string) {
  if (!cityIds.has(name)) {
    const cities = await call<{ id: number; name: string }[]>('GET', `/cities?q=${encodeURIComponent(name)}`, { token })
    cityIds.set(name, cities.find((c) => c.name === name)!.id)
  }
  return cityIds.get(name)!
}

/** Signs up through the API (OTP read from the log) and returns the tokens. The profile is empty. */
export async function signUp(phone = newPhone()): Promise<Session> {
  await call('POST', '/auth/otp/request', { body: { phone } })
  const code = await readOtp(phone)
  const result = await call('POST', '/auth/otp/verify', { body: { phone, code, acceptTerms: true } })
  return { phone, id: result.user.id, name: '', accessToken: result.accessToken, refreshToken: result.refreshToken }
}

/** Fills in a complete profile with a photo. */
export async function completeProfile(session: Session, options: { name: string; gender: Gender }) {
  const photoKey = await uploadViaApi(session.accessToken, '/me/photo-upload-url')
  await call('PATCH', '/me', {
    token: session.accessToken,
    body: {
      name: options.name,
      dob: '1995-04-10',
      gender: options.gender,
      homeCityId: await cityId(session.accessToken, 'Jaipur'),
      languages: ['English'],
      photoKey,
    },
  })
  session.name = options.name
}

/** Submits an ID and a selfie, leaving the user PENDING (waiting for the admin). */
export async function submitId(session: Session) {
  // The selfie must be taken for a pose the server issued first.
  await call('POST', '/me/id-verification/selfie-pose', { token: session.accessToken })
  const selfieKey = await uploadViaApi(session.accessToken, '/me/id-verification/selfie-upload-url', 'image/jpeg')
  const idImageKey = await uploadViaApi(session.accessToken, '/me/id-verification/upload-url')
  await call('POST', '/me/id-verification', { token: session.accessToken, body: { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey, selfieKey } })
}

/** A user with a complete profile; ID not submitted. */
export async function createUser(options: { name?: string; gender?: Gender } = {}) {
  const session = await signUp()
  await completeProfile(session, { name: options.name ?? newName('Asha'), gender: options.gender ?? 'FEMALE' })
  return session
}

/** A user whose ID is submitted and waits in the admin queue. */
export async function createPendingUser(options: { name?: string; gender?: Gender } = {}) {
  const session = await createUser(options)
  await submitId(session)
  return session
}

/** A verified user: sign-up, profile, photo and ID through the API, then the admin approves in the admin panel UI. */
export async function createVerifiedUser(admin: Page, options: { name?: string; gender?: Gender } = {}) {
  const session = await createPendingUser(options)
  await approveInAdmin(admin, session.name)
  return session
}

export async function postTrip(
  session: Session,
  trip: { from: string; to: string; dateFrom: string; dateTo: string; lookingFor?: 'ANY' | 'WOMEN' | 'MEN' },
) {
  return call<{ id: string }>('POST', '/trips', {
    token: session.accessToken,
    body: {
      sourceCityId: await cityId(session.accessToken, trip.from),
      destCityId: await cityId(session.accessToken, trip.to),
      dateFrom: trip.dateFrom,
      dateTo: trip.dateTo,
      mode: 'TRAIN',
      lookingFor: trip.lookingFor ?? 'ANY',
    },
  })
}

export const like = (session: Session, tripId: string, targetTripId: string) =>
  call<{ matched: boolean; requestId?: string }>('POST', `/trips/${tripId}/swipes`, { token: session.accessToken, body: { targetTripId, action: 'LIKE' } })

/** Both people like each other's trip (both must be verified); returns the match, an open chat. */
export async function matchTrips(first: Session, firstTripId: string, second: Session, secondTripId: string) {
  await like(first, firstTripId, secondTripId)
  const { requestId } = await like(second, secondTripId, firstTripId)
  return { id: requestId! }
}

/** Posts a chat message as this person, through the API. */
export const sendMessage = (session: Session, requestId: string, body: string) =>
  call('POST', `/requests/${requestId}/messages`, { token: session.accessToken, body: { body } })

// ---------- browser ----------

/** A new phone-sized browser window. With a session it is already logged in (the refresh token is in local storage). */
export async function openPage(browser: Browser, session?: Session, path = '/'): Promise<Page> {
  const context = await browser.newContext({
    baseURL: WEB_URL,
    ...MOBILE,
    storageState: session
      ? { cookies: [], origins: [{ origin: WEB_URL, localStorage: [{ name: 'saathi.refreshToken', value: session.refreshToken }] }] }
      : undefined,
  })
  const page = await context.newPage()
  await page.goto(path)
  // Wait until the app has swapped the refresh token for a session. Navigating away mid-refresh would lose the
  // rotated token and the next load would count as token reuse and end the session (documented limit, docs section 8).
  // The Profile tab is only in the page for a signed-in person (a guest has "Log in" in its place). It is attached
  // but not visible inside a chat on a phone, where the tab bar is hidden, so check the DOM and not visibility.
  if (session) await expect(page.locator('nav[aria-label="Main"] a[href="/me"]')).toBeAttached() // a CSS locator: role queries skip hidden elements
  return page
}

/** Types into a city box and picks the suggestion that starts with the city name. */
export async function pickCity(page: Page, label: string, city: string) {
  await page.getByLabel(label).fill(city)
  await page.getByRole('option', { name: new RegExp(`^${city},`) }).click()
}

export async function fillRoute(page: Page, route: { from: string; to: string; dateFrom: string; dateTo: string; lookingFor?: string }) {
  await pickCity(page, 'Leaving from', route.from)
  await pickCity(page, 'Going to', route.to)
  await page.getByLabel('Start date').fill(route.dateFrom)
  await page.getByLabel('End date').fill(route.dateTo)
  if (route.lookingFor) await page.getByLabel('Looking for').selectOption({ label: route.lookingFor })
}

/** Opens the deck of the user's trip (default: the first open one) in the list view, where every traveller of the deck is on screen at once. */
export async function openDeckList(page: Page, tripId?: string) {
  await page.goto(tripId ? `/search?trip=${tripId}` : '/search')
  await page.getByRole('button', { name: 'List' }).click()
  return page.getByRole('list', { name: 'Travellers' })
}

/** Asks for an OTP on the login page and returns once the code box is shown. */
export async function requestOtpInUi(page: Page, phone: string) {
  await page.goto('/login')
  await page.getByLabel('Mobile number').fill(phone.replace('+91', ''))
  await page.getByRole('button', { name: 'Send OTP' }).click()
  await expect(page.getByLabel('6-digit code')).toBeVisible()
}

/** Admin opens the ID queue, looks at the ID image and the selfie (Approve stays disabled until then) and approves. */
export async function approveInAdmin(admin: Page, name: string) {
  await admin.goto('/admin/verifications')
  const card = admin.getByRole('article', { name, exact: true })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'View ID and selfie' }).click()
  await expect(card.getByRole('img', { name: `ID document of ${name}` })).toBeVisible()
  await expect(card.getByRole('img', { name: `Selfie of ${name}` })).toBeVisible()
  await card.getByRole('button', { name: 'Approve' }).click()
  await expect(card).toBeHidden()
}
