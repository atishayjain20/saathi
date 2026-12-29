import { Capacitor } from '@capacitor/core'
import type { Contact } from './contacts'
import { agoText } from './time'

const LAST_FIX_KEY = 'saathi.lastFix'
const FIX_TIMEOUT_MS = 8000
/** An older "last known" location would mislead the people reading it, so SOS sends none instead. */
const LAST_FIX_MAX_AGE_MS = 24 * 3_600_000

/** `at` is a time in milliseconds. */
export interface Fix {
  lat: number
  lng: number
  accuracyM: number | null
  at: number
}

export function saveLastFix(fix: Fix) {
  localStorage.setItem(LAST_FIX_KEY, JSON.stringify({ v: 1, ...fix }))
}

/** The last location this phone gave Saathi, or null when there is none or it is too old to trust. */
export function loadLastFix(now = Date.now()): Fix | null {
  try {
    const data = JSON.parse(localStorage.getItem(LAST_FIX_KEY) ?? 'null')
    const numbers = data && [data.lat, data.lng, data.at].every((n) => typeof n === 'number' && Number.isFinite(n))
    if (!numbers || now - data.at > LAST_FIX_MAX_AGE_MS) return null
    return { lat: data.lat, lng: data.lng, accuracyM: typeof data.accuracyM === 'number' ? data.accuracyM : null, at: data.at }
  } catch {
    return null
  }
}

/** One GPS reading, or null on any problem (no permission, no signal, no geolocation, no answer in time). Needs no data network. */
export function getFix(): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    // Some browsers never call back (a prompt left open); give up a moment after the limit we asked for.
    const timer = setTimeout(() => resolve(null), FIX_TIMEOUT_MS + 1000)
    const done = (fix: Fix | null) => (clearTimeout(timer), resolve(fix))
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => done({ lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy ?? null, at: timestamp }),
      () => done(null),
      { enableHighAccuracy: true, timeout: FIX_TIMEOUT_MS, maximumAge: 300000 },
    )
  })
}

export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lng.toFixed(5)}`

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** `location` is null when there is none. `fresh` says the fix was just read, not remembered from earlier. */
export function buildSosMessage(senderName: string, location: { fix: Fix; fresh: boolean } | null, now = Date.now()) {
  const start = `SOS from ${senderName || 'a Saathi user'} (Saathi app). I need help.`
  if (!location) return `${start} My location is not available. Please call me.`
  const { fix, fresh } = location
  const url = mapsUrl(fix.lat, fix.lng)
  if (!fresh) return `${start} My last known location (${agoText(fix.at, now)}): ${url} Please call me.`
  const accuracy = fix.accuracyM === null ? '' : `accurate to ${Math.round(fix.accuracyM)} m, `
  return `${start} My location: ${url} (${accuracy}at ${clock(fix.at)}). Please call me.`
}

export type Platform = 'android' | 'ios' | 'other'

export function detectPlatform(): Platform {
  const ua = navigator.userAgent
  if (Capacitor.getPlatform() === 'android' || /Android/i.test(ua)) return 'android'
  // An iPad in desktop mode calls itself a Mac but has a touch screen.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  return 'other'
}

/** The links that put `text` in a message to every contact. WhatsApp cannot prefill several recipients, so it opens its own chat picker then. */
export function buildSosUris(contacts: Contact[], text: string, platform: Platform) {
  const body = encodeURIComponent(text)
  const numbers = contacts.map((c) => c.phone).join(',')
  const sms = platform === 'ios' ? `sms:/open?addresses=${numbers}&body=${body}` : `sms:${numbers}?body=${body}`
  const whatsapp = `https://wa.me/${contacts.length === 1 ? contacts[0].phone.replace(/\D/g, '') : ''}?text=${body}`
  return { sms, whatsapp }
}

/** The phone's own app takes over for sms:, tel: and wa.me links. */
export const openUri = (uri: string) => void (window.location.href = uri)
