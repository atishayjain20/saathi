import { Capacitor } from '@capacitor/core'
import { LiveLocation } from '../native/liveLocation'
import { saveLastFix } from './sos'

const SEEN_KEY = 'saathi.locationDisclosure'
const PERMISSION_PROBE_MS = 15000

export type LocationPermission = 'granted' | 'prompt' | 'denied' | 'unknown'

/** The Android app has the native live location plugin (an older app build does not). */
export const nativeAvailable = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LiveLocation')

export async function readLocationPermission(): Promise<LocationPermission> {
  try {
    if (nativeAvailable()) {
      const { location } = await LiveLocation.checkPermissions()
      return location === 'prompt-with-rationale' ? 'prompt' : location
    }
    const status = await navigator.permissions.query({ name: 'geolocation' })
    return status.state
  } catch {
    return 'unknown'
  }
}

export const hasSeenDisclosure = () => localStorage.getItem(SEEN_KEY) === '1'
export const markDisclosureSeen = () => localStorage.setItem(SEEN_KEY, '1')

/** Play policy: the in-app disclosure comes before the system's location prompt. It is shown once, unless the system will not ask (already allowed or blocked). */
export async function needsDisclosure() {
  const permission = await readLocationPermission()
  return permission !== 'granted' && permission !== 'denied' && !hasSeenDisclosure()
}

/** Call only after the disclosure. Shows the system prompt, and returns whether the person allowed location. */
export async function requestLocationPermission(): Promise<'granted' | 'denied'> {
  if (nativeAvailable()) {
    try {
      return (await LiveLocation.requestPermissions()).location === 'granted' ? 'granted' : 'denied'
    } catch {
      // The plugin could not ask; the page's own geolocation prompt below still can.
    }
  }
  if (!navigator.geolocation) return 'denied'
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => {
        saveLastFix({ lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy ?? null, at: timestamp })
        resolve('granted')
      },
      // Code 1 is a refusal. No signal yet (2, 3) still means the person allowed it.
      (error) => resolve(error.code === 1 ? 'denied' : 'granted'),
      { enableHighAccuracy: true, timeout: PERMISSION_PROBE_MS },
    )
  })
}
