import { buildSosMessage, buildSosUris, detectPlatform, getFix, loadLastFix, mapsUrl, saveLastFix } from './sos'

const asha = { senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }, { name: 'Meera', phone: '+919876543210' }] }
const fix = { lat: 12.9716, lng: 77.5946, accuracyM: 20.4, at: new Date(2027, 0, 6, 10, 42).getTime() }

describe('mapsUrl', () => {
  it('builds a Google Maps search link with 5 decimals', () => {
    expect(mapsUrl(12.9716, 77.5946)).toBe('https://www.google.com/maps/search/?api=1&query=12.97160,77.59460')
  })
})

describe('buildSosMessage', () => {
  const now = fix.at + 25 * 60_000
  it('names the sender, the link, the accuracy and the time for a fresh fix', () => {
    expect(buildSosMessage('Asha', { fix, fresh: true }, now)).toBe(
      'SOS from Asha (Saathi app). I need help. My location: https://www.google.com/maps/search/?api=1&query=12.97160,77.59460 (accurate to 20 m, at 10:42). Please call me.',
    )
  })
  it('says last known and how long ago for an older fix', () => {
    expect(buildSosMessage('Asha', { fix, fresh: false }, now)).toBe(
      'SOS from Asha (Saathi app). I need help. My last known location (25 min ago): https://www.google.com/maps/search/?api=1&query=12.97160,77.59460 Please call me.',
    )
  })
  it('says the location is not available when there is none', () => {
    expect(buildSosMessage('Asha', null, now)).toBe('SOS from Asha (Saathi app). I need help. My location is not available. Please call me.')
  })
  it('leaves out the accuracy when the phone did not report it', () => {
    expect(buildSosMessage('Asha', { fix: { ...fix, accuracyM: null }, fresh: true }, now)).not.toMatch(/accurate/)
  })
  it('falls back to a generic sender when the name is empty', () => {
    expect(buildSosMessage('', null, now)).toMatch(/^SOS from a Saathi user \(Saathi app\)/)
  })
})

describe('buildSosUris', () => {
  const text = 'SOS & help #1 100%'
  const encoded = encodeURIComponent(text)

  it('Android: comma separated numbers and an encoded body', () => {
    expect(buildSosUris(asha.contacts, text, 'android').sms).toBe(`sms:+919812345678,+919876543210?body=${encoded}`)
  })
  it('iPhone: /open?addresses= with the body', () => {
    expect(buildSosUris(asha.contacts, text, 'ios').sms).toBe(`sms:/open?addresses=+919812345678,+919876543210&body=${encoded}`)
  })
  it('encodes & and # so they cannot cut the body short', () => {
    const { sms } = buildSosUris(asha.contacts, text, 'android')
    expect(sms).not.toMatch(/body=.*[&#]/)
    expect(sms).toContain('%26')
    expect(sms).toContain('%23')
  })
  it('WhatsApp with one contact goes straight to that chat, digits only', () => {
    expect(buildSosUris([asha.contacts[0]], text, 'android').whatsapp).toBe(`https://wa.me/919812345678?text=${encoded}`)
  })
  it('WhatsApp with several contacts opens the chat picker', () => {
    expect(buildSosUris(asha.contacts, text, 'ios').whatsapp).toBe(`https://wa.me/?text=${encoded}`)
  })
  it('treats any other device like Android', () => {
    expect(buildSosUris(asha.contacts, text, 'other').sms).toMatch(/^sms:\+919812345678,/)
  })
})

describe('detectPlatform', () => {
  it.each([
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120', 'android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari', 'ios'],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari', 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120', 'other'],
  ])('%s is %s', (userAgent, expected) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    expect(detectPlatform()).toBe(expected)
  })
})

describe('last known fix', () => {
  it('round-trips and is null when missing or damaged', () => {
    expect(loadLastFix()).toBeNull()
    saveLastFix(fix)
    expect(loadLastFix()).toEqual(fix)
    localStorage.setItem('saathi.lastFix', '{"lat":"x"}')
    expect(loadLastFix()).toBeNull()
  })
})

describe('getFix', () => {
  const position = (lat: number, lng: number, accuracy = 15) => ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: 1_800_000_000_000 })

  it('asks for a high-accuracy fix with an 8 second limit and a 5 minute cache, and returns it', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok(position(12.9, 77.5) as GeolocationPosition))
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
    expect(await getFix()).toEqual({ lat: 12.9, lng: 77.5, accuracyM: 15, at: 1_800_000_000_000 })
    expect((getCurrentPosition.mock.calls[0] as unknown[])[2]).toEqual({ enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 })
  })

  it('returns null on an error', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError) } })
    expect(await getFix()).toBeNull()
  })

  it('returns null when the phone never answers, shortly after the limit', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: () => {} } })
    const result = getFix()
    await vi.advanceTimersByTimeAsync(9000)
    expect(await result).toBeNull()
  })

  it('returns null when the browser has no geolocation', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined })
    expect(await getFix()).toBeNull()
  })
})
