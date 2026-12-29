import { http, HttpResponse } from 'msw'
import { API } from '../test/utils'
import { server } from '../test/setup'
import { distanceM, endSharesOnDevice, familyLink, isActive, loadShares, postPoint, saveShares, shouldSend, type StoredShare } from './liveShares'

const share = (over: Partial<StoredShare> = {}): StoredShare => ({
  id: 's1',
  audience: 'MATCH',
  requestId: 'r1',
  tripId: null,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  key: 'device-key',
  label: 'Ravi',
  ...over,
})

describe('stored shares', () => {
  it('are kept per user and ignored for anyone else', () => {
    saveShares('u1', [share()])
    expect(JSON.parse(localStorage.getItem('saathi.liveShares')!)).toMatchObject({ v: 1, userId: 'u1', shares: [{ id: 's1' }] })
    expect(loadShares('u1')).toHaveLength(1)
    expect(loadShares('u2')).toEqual([])
    expect(loadShares(undefined)).toEqual([])
  })
  it('drop shares whose time is up and survive damaged data', () => {
    saveShares('u1', [share(), share({ id: 's2', expiresAt: new Date(Date.now() - 1000).toISOString() })])
    expect(loadShares('u1').map((s) => s.id)).toEqual(['s1'])
    localStorage.setItem('saathi.liveShares', 'nope')
    expect(loadShares('u1')).toEqual([])
    expect(isActive(share({ expiresAt: new Date(0).toISOString() }))).toBe(false)
  })
})

describe('when to send a point', () => {
  const here = { lat: 12.9716, lng: 77.5946, at: 1_000_000 }
  it('sends the first point', () => expect(shouldSend(null, here)).toBe(true))
  it('skips a point under 50 m and under 120 s after the last', () => {
    expect(shouldSend(here, { lat: 12.9718, lng: 77.5946, at: here.at + 30_000 })).toBe(false) // about 22 m
  })
  it('sends after 50 m', () => {
    expect(shouldSend(here, { lat: 12.9722, lng: 77.5946, at: here.at + 30_000 })).toBe(true) // about 67 m
  })
  it('sends after 120 s even when standing still', () => {
    expect(shouldSend(here, { ...here, at: here.at + 120_000 })).toBe(true)
  })
  it('measures distance in metres', () => {
    expect(Math.round(distanceM(here, { lat: 12.9722, lng: 77.5946 }))).toBeGreaterThan(60)
    expect(Math.round(distanceM(here, { lat: 12.9722, lng: 77.5946 }))).toBeLessThan(75)
  })
})

describe('postPoint', () => {
  const point = { lat: 12.97161234, lng: 77.5946, accuracyM: 20.6, at: Date.UTC(2027, 0, 6, 5, 0, 0) }
  it('sends the key in a header and no login token, and rounds the accuracy', async () => {
    let seen: { key: string | null; auth: string | null; body: unknown } | undefined
    server.use(http.post(`${API}/location-shares/s1/points`, async ({ request }) => {
      seen = { key: request.headers.get('x-share-key'), auth: request.headers.get('authorization'), body: await request.json() }
      return new HttpResponse(null, { status: 204 })
    }))
    expect(await postPoint(share(), point)).toBe('ok')
    expect(seen).toEqual({ key: 'device-key', auth: null, body: { lat: 12.97161234, lng: 77.5946, accuracyM: 21, at: '2027-01-06T05:00:00.000Z' } })
  })
  it.each([404, 410, 401])('says gone on %i', async (status) => {
    server.use(http.post(`${API}/location-shares/s1/points`, () => new HttpResponse(null, { status })))
    expect(await postPoint(share(), point)).toBe('gone')
  })
  it('says retry on a server error or no network, and never throws', async () => {
    server.use(http.post(`${API}/location-shares/s1/points`, () => new HttpResponse(null, { status: 503 })))
    expect(await postPoint(share(), point)).toBe('retry')
    server.use(http.post(`${API}/location-shares/s1/points`, () => HttpResponse.error()))
    expect(await postPoint(share(), point)).toBe('retry')
  })
})

describe('familyLink', () => {
  it('keeps the token in the fragment, which browsers never send to the server', () => {
    expect(familyLink('abc_-123')).toBe(`${window.location.origin}/live#abc_-123`)
  })
})

describe('endSharesOnDevice', () => {
  it('ends each share with its own key and forgets them, without needing a login', async () => {
    saveShares('u1', [share(), share({ id: 's2', key: 'k2' }), share({ id: 's3', key: undefined })])
    const ended: string[] = []
    server.use(http.post(`${API}/location-shares/:id/end`, ({ request, params }) => (ended.push(`${params.id}:${request.headers.get('x-share-key')}`), new HttpResponse(null, { status: 204 }))))
    endSharesOnDevice()
    expect(localStorage.getItem('saathi.liveShares')).toBeNull()
    await vi.waitFor(() => expect(ended.sort()).toEqual(['s1:device-key', 's2:k2']))
  })
})
