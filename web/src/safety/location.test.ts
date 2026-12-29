import { Capacitor } from '@capacitor/core'
import { hasSeenDisclosure, markDisclosureSeen, needsDisclosure, nativeAvailable, readLocationPermission, requestLocationPermission } from './location'
import { loadLastFix } from './sos'

const live = vi.hoisted(() => ({ checkPermissions: vi.fn(), requestPermissions: vi.fn() }))
vi.mock('../native/liveLocation', () => ({ LiveLocation: live }))

const stubPermissions = (state: string | Error) =>
  vi.stubGlobal('navigator', { ...navigator, permissions: { query: vi.fn(async () => (state instanceof Error ? Promise.reject(state) : { state })) } })

describe('readLocationPermission (browser)', () => {
  it.each(['granted', 'prompt', 'denied'])('reports %s from the Permissions API', async (state) => {
    stubPermissions(state)
    expect(await readLocationPermission()).toBe(state)
  })
  it('reports unknown when the browser cannot say', async () => {
    stubPermissions(new Error('unsupported'))
    expect(await readLocationPermission()).toBe('unknown')
    vi.stubGlobal('navigator', { ...navigator, permissions: undefined })
    expect(await readLocationPermission()).toBe('unknown')
  })
})

describe('needsDisclosure', () => {
  it('is true until the person has seen the disclosure, unless location is already granted or blocked', async () => {
    stubPermissions('prompt')
    expect(await needsDisclosure()).toBe(true)
    markDisclosureSeen()
    expect(hasSeenDisclosure()).toBe(true)
    expect(await needsDisclosure()).toBe(false)
    localStorage.clear()
    stubPermissions('granted')
    expect(await needsDisclosure()).toBe(false)
    stubPermissions('denied')
    expect(await needsDisclosure()).toBe(false)
  })
})

describe('requestLocationPermission (browser)', () => {
  const ask = (result: { ok?: GeolocationPosition; error?: number }) =>
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: { getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => (result.ok ? ok(result.ok) : fail({ code: result.error } as GeolocationPositionError)) },
    })

  it('is granted when a position arrives, and remembers it as the last fix', async () => {
    ask({ ok: { coords: { latitude: 12.9, longitude: 77.5, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition })
    expect(await requestLocationPermission()).toBe('granted')
    expect(loadLastFix()).toMatchObject({ lat: 12.9, lng: 77.5 })
  })
  it('is denied when the person refuses (error code 1)', async () => {
    ask({ error: 1 })
    expect(await requestLocationPermission()).toBe('denied')
  })
  it('is still granted when there is only no signal yet (error code 2 or 3)', async () => {
    ask({ error: 3 })
    expect(await requestLocationPermission()).toBe('granted')
  })
})

describe('on the Android app with the live location plugin', () => {
  beforeEach(() => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true)
    live.checkPermissions.mockReset()
    live.requestPermissions.mockReset()
  })
  it('is available only on a native platform that has the plugin', () => {
    expect(nativeAvailable()).toBe(true)
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(false)
    expect(nativeAvailable()).toBe(false)
  })
  it('asks the plugin, treating "prompt-with-rationale" as prompt', async () => {
    live.checkPermissions.mockResolvedValue({ location: 'prompt-with-rationale', notifications: 'granted' })
    expect(await readLocationPermission()).toBe('prompt')
  })
  it('requests the permission through the plugin', async () => {
    live.requestPermissions.mockResolvedValue({ location: 'granted', notifications: 'denied' })
    expect(await requestLocationPermission()).toBe('granted')
    live.requestPermissions.mockResolvedValue({ location: 'denied', notifications: 'denied' })
    expect(await requestLocationPermission()).toBe('denied')
  })
})
