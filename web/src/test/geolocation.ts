import { vi } from 'vitest'

/** A GPS reading as the browser hands it over. */
export const position = (lat = 12.9716, lng = 77.5946, accuracy = 20, timestamp = Date.now()) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp }) as GeolocationPosition

/**
 * Replaces navigator.geolocation and navigator.permissions (setup.ts removes them after each test).
 * `moveTo` delivers a reading to every running watchPosition; `fail` makes the next getCurrentPosition fail with a code.
 */
export function stubGeolocation(options: { permission?: PermissionState; fix?: GeolocationPosition | null; errorCode?: number } = {}) {
  const watchers = new Map<number, PositionCallback>()
  let nextId = 1
  const state = { permission: options.permission ?? 'prompt', fix: options.fix === undefined ? position() : options.fix, errorCode: options.errorCode ?? 1 }
  const geolocation = {
    getCurrentPosition: vi.fn((ok: PositionCallback, fail?: PositionErrorCallback) => {
      if (state.fix) {
        state.permission = 'granted'
        ok(state.fix)
      } else fail?.({ code: state.errorCode } as GeolocationPositionError)
    }),
    watchPosition: vi.fn((ok: PositionCallback) => {
      watchers.set(nextId, ok)
      return nextId++
    }),
    clearWatch: vi.fn((id: number) => void watchers.delete(id)),
  }
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation })
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: state.permission })) } })
  return {
    geolocation,
    state,
    watchersRunning: () => watchers.size,
    moveTo: (reading: GeolocationPosition) => watchers.forEach((callback) => callback(reading)),
  }
}
