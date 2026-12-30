import { http, HttpResponse } from 'msw'
import { server } from './test/setup'
import { API, dateInDays, myTrip } from './test/utils'
import { addGuestTrip, clearGuestTrips, loadGuestTrips, removeGuestTrip, syncGuestTrips, tripBody } from './guestTrips'

const KEY = 'saathi.guestTrips'
const jaipur = { id: 1, name: 'Jaipur', state: 'Rajasthan' }
const manali = { id: 2, name: 'Manali', state: 'Himachal Pradesh' }
const goa = { id: 3, name: 'Goa', state: 'Goa' }
const draft = (over = {}) => ({ sourceCity: jaipur, destCity: manali, dateFrom: dateInDays(30), dateTo: dateInDays(34), dateFlex: 'FIXED' as const, mode: 'BUS' as const, lookingFor: 'ANY' as const, note: null, ...over })

/** Serve /trips/mine and record every POST /trips body. */
function serveTrips(mine: unknown[] = [], post: (n: number) => Response | Promise<Response> = () => HttpResponse.json({}, { status: 201 })) {
  const posted: Record<string, unknown>[] = []
  server.use(
    http.get(`${API}/trips/mine`, () => HttpResponse.json(mine)),
    http.post(`${API}/trips`, async ({ request }) => {
      posted.push((await request.json()) as Record<string, unknown>)
      return post(posted.length)
    }),
  )
  return posted
}

describe('guest trip storage', () => {
  it.each([['is missing', null], ['is broken JSON', '{nope'], ['is not an array', '{"a":1}']])('returns no trips when the stored value %s', (_name, raw) => {
    if (raw !== null) localStorage.setItem(KEY, raw)
    expect(loadGuestTrips()).toEqual([])
  })

  it('adds a trip first with a local- id and OPEN status', () => {
    addGuestTrip(draft())
    addGuestTrip(draft({ destCity: goa }))
    const [newest, oldest] = loadGuestTrips()
    expect(newest).toMatchObject({ destCity: goa, status: 'OPEN' })
    expect(newest.id).toMatch(/^local-/)
    expect(oldest.destCity).toEqual(manali)
  })

  it('removes only the named trip and keeps one another tab added meanwhile', () => {
    addGuestTrip(draft())
    const [first] = loadGuestTrips()
    // another tab writes straight to storage
    localStorage.setItem(KEY, JSON.stringify([{ ...first, id: 'local-other' }, first]))
    removeGuestTrip(first.id)
    expect(loadGuestTrips().map((t) => t.id)).toEqual(['local-other'])
  })

  it('clears every trip', () => {
    addGuestTrip(draft())
    clearGuestTrips()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('builds the POST body with a trimmed note only when there is one', () => {
    const [withNote] = (addGuestTrip(draft({ note: '  early start ' })), loadGuestTrips())
    expect(tripBody(withNote)).toEqual({ sourceCityId: 1, destCityId: 2, dateFrom: dateInDays(30), dateTo: dateInDays(34), mode: 'BUS', lookingFor: 'ANY', note: 'early start' })
    expect(tripBody({ ...withNote, note: '   ' })).not.toHaveProperty('note')
    expect(tripBody(withNote)).not.toHaveProperty('dateFlex') // fixed is the server's default
    expect(tripBody({ ...withNote, dateFlex: 'ANYTIME' })).toMatchObject({ dateFlex: 'ANYTIME' })
  })

  it('sends includeNearby only when it is off, because on is the server default', () => {
    expect(tripBody(draft())).not.toHaveProperty('includeNearby')
    expect(tripBody(draft({ includeNearby: true }))).not.toHaveProperty('includeNearby')
    expect(tripBody(draft({ includeNearby: false }))).toMatchObject({ includeNearby: false })
  })

  it('keeps includeNearby on the trip saved on the phone', () => {
    addGuestTrip(draft({ includeNearby: false }))
    expect(loadGuestTrips()[0]).toMatchObject({ includeNearby: false })
  })
})

describe('syncGuestTrips', () => {
  it('posts each trip oldest first and removes each after it was created', async () => {
    addGuestTrip(draft({ destCity: manali }))
    addGuestTrip(draft({ destCity: goa }))
    const posted = serveTrips()
    const result = await syncGuestTrips()
    expect(posted.map((b) => b.destCityId)).toEqual([2, 3])
    expect(result).toMatchObject({ added: 2, alreadyThere: 0, expired: 0, failed: [] })
    expect(loadGuestTrips()).toEqual([])
  })

  it('skips and removes a trip already open in the account, and posts two identical guest trips once', async () => {
    addGuestTrip(draft())
    addGuestTrip(draft())
    addGuestTrip(draft({ destCity: goa }))
    const posted = serveTrips([myTrip('t9', { destCity: goa, dateFrom: dateInDays(30), dateTo: dateInDays(34) })])
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(1)
    expect(posted[0].destCityId).toBe(2)
    expect(result).toMatchObject({ added: 1, alreadyThere: 2 })
    expect(loadGuestTrips()).toEqual([])
  })

  it('posts a trip whose route and dates match an open account trip but whose mode or "looking for" differs', async () => {
    addGuestTrip(draft({ mode: 'TRAIN' }))
    addGuestTrip(draft({ lookingFor: 'WOMEN' }))
    const posted = serveTrips([myTrip('t9')]) // same route and dates, BUS, ANY
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(2)
    expect(result).toMatchObject({ added: 2, alreadyThere: 0 })
  })

  it('treats a trip saved on the phone before dateFlex existed as fixed, so it is not posted again', async () => {
    const old: Record<string, unknown> = draft()
    delete old.dateFlex
    localStorage.setItem(KEY, JSON.stringify([{ ...old, id: 'local-old', status: 'OPEN' }]))
    const posted = serveTrips([myTrip('t9')]) // same route and dates, FIXED
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(0)
    expect(result).toMatchObject({ added: 0, alreadyThere: 1 })
    expect(loadGuestTrips()).toEqual([])
  })

  it('treats a trip saved on the phone before includeNearby existed as on, so it is not posted again', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ ...draft(), id: 'local-old', status: 'OPEN' }]))
    const posted = serveTrips([myTrip('t9')]) // same trip, includeNearby on
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(0)
    expect(result).toMatchObject({ added: 0, alreadyThere: 1 })
  })

  it('posts a trip with nearby places off, with includeNearby false, even when an account trip has the same route and dates', async () => {
    addGuestTrip(draft({ includeNearby: false }))
    const posted = serveTrips([myTrip('t9')])
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ includeNearby: false })
    expect(result).toMatchObject({ added: 1 })
  })

  it('posts a flexible-dates trip even when a fixed account trip has the same route and dates', async () => {
    addGuestTrip(draft({ dateFlex: 'ANYTIME' }))
    const posted = serveTrips([myTrip('t9')])
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ dateFlex: 'ANYTIME' })
    expect(result).toMatchObject({ added: 1, alreadyThere: 0 })
  })

  it.each([
    ['WEEKENDS', { dateFrom: dateInDays(-1), dateTo: dateInDays(60) }],
    ['ANYTIME', { dateFrom: dateInDays(-5), dateTo: dateInDays(40) }],
  ] as const)('posts a %s guest trip whose window already started, from today', async (dateFlex, dates) => {
    addGuestTrip(draft({ dateFlex, ...dates }))
    const posted = serveTrips()
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ dateFlex, dateFrom: dateInDays(0), dateTo: dates.dateTo })
    expect(result).toMatchObject({ added: 1, expired: 0 })
    expect(loadGuestTrips()).toEqual([])
  })

  it('drops a flexible guest trip whose window is over', async () => {
    addGuestTrip(draft({ dateFlex: 'ANYTIME', dateFrom: dateInDays(-20), dateTo: dateInDays(-1) }))
    const posted = serveTrips()
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(0)
    expect(result.expired).toBe(1)
  })

  it('removes without posting a trip that already started, and counts it as expired', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ ...draft({ dateFrom: dateInDays(-2), dateTo: dateInDays(1) }), id: 'local-old', status: 'OPEN' }]))
    const posted = serveTrips()
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(0)
    expect(result.expired).toBe(1)
    expect(loadGuestTrips()).toEqual([])
  })

  it('keeps this trip and every later one when the limit answers 409, and stops posting', async () => {
    addGuestTrip(draft({ destCity: manali }))
    addGuestTrip(draft({ destCity: goa }))
    addGuestTrip(draft({ destCity: { id: 4, name: 'Leh', state: 'Ladakh' } }))
    const posted = serveTrips([], (n) => (n === 1 ? HttpResponse.json({}, { status: 201 }) : HttpResponse.json({ message: 'limit' }, { status: 409 })))
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(2)
    expect(result.added).toBe(1)
    expect(result.failed).toHaveLength(2)
    expect(result.failed[0].message).toMatch(/already have 10 open trips/i)
    expect(loadGuestTrips()).toHaveLength(2)
  })

  it.each([['a network error', () => HttpResponse.error()], ['a 503', () => new HttpResponse(null, { status: 503 })]])('keeps the unsent trips on %s', async (_name, fail) => {
    addGuestTrip(draft({ destCity: manali }))
    addGuestTrip(draft({ destCity: goa }))
    const posted = serveTrips([], fail)
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(1)
    expect(result.failed).toHaveLength(2)
    expect(loadGuestTrips()).toHaveLength(2)
  })

  it('keeps a trip the server rejects with 400 and carries on with the next one', async () => {
    addGuestTrip(draft({ destCity: manali }))
    addGuestTrip(draft({ destCity: goa }))
    const posted = serveTrips([], (n) => (n === 1 ? HttpResponse.json({ message: 'Unknown city' }, { status: 400 }) : HttpResponse.json({}, { status: 201 })))
    const result = await syncGuestTrips()
    expect(posted).toHaveLength(2)
    expect(result).toMatchObject({ added: 1 })
    expect(result.failed).toEqual([expect.objectContaining({ message: 'Unknown city' })])
    expect(loadGuestTrips()).toHaveLength(1)
  })

  it('keeps everything and posts nothing when /trips/mine cannot be read', async () => {
    addGuestTrip(draft())
    const posted: unknown[] = []
    server.use(http.get(`${API}/trips/mine`, () => new HttpResponse(null, { status: 503 })), http.post(`${API}/trips`, () => (posted.push(1), HttpResponse.json({}, { status: 201 }))))
    const result = await syncGuestTrips()
    expect(result.error).toBeTruthy()
    expect(posted).toHaveLength(0)
    expect(loadGuestTrips()).toHaveLength(1)
  })

  it('sends one POST per trip when called twice at once', async () => {
    addGuestTrip(draft({ destCity: manali }))
    addGuestTrip(draft({ destCity: goa }))
    const posted = serveTrips()
    await Promise.all([syncGuestTrips(), syncGuestTrips()])
    expect(posted).toHaveLength(2)
  })
})
