import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, dateInDays, mockCities, myTrip, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'
import { addMonths } from '../../dates'

const post = () => screen.getByRole('button', { name: /post trip/i })

async function pickCity(user: ReturnType<typeof userEvent.setup>, label: string, text: string, option: string) {
  await user.type(screen.getByLabelText(label), text)
  await user.click(await screen.findByRole('option', { name: option }))
}

async function fillValidTrip(user: ReturnType<typeof userEvent.setup>) {
  await pickCity(user, 'Leaving from', 'Ja', 'Jaipur, Rajasthan')
  await pickCity(user, 'Going to', 'Ma', 'Manali, Himachal Pradesh')
  await user.type(screen.getByLabelText('Start date'), dateInDays(10))
  await user.type(screen.getByLabelText('End date'), dateInDays(14))
}

describe('Post a trip', () => {
  beforeEach(() => {
    signedInAs(completeUser)
    mockCities()
  })

  it('sends nothing and focuses the first problem when the form is empty', async () => {
    const created = vi.fn()
    server.use(http.post(`${API}/trips`, () => (created(), HttpResponse.json({}, { status: 201 }))))
    const user = userEvent.setup()
    renderApp('/trips/new')
    await user.click(await screen.findByRole('button', { name: /post trip/i }))
    expect(screen.getByLabelText('Leaving from')).toHaveFocus()
    expect(screen.getByText(/pick the city you are leaving from/i)).toBeInTheDocument()
    expect(created).not.toHaveBeenCalled()
  })

  it('rejects the same city twice, a past start, and an end before the start', async () => {
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    await pickCity(user, 'Leaving from', 'Ja', 'Jaipur, Rajasthan')
    await pickCity(user, 'Going to', 'Ja', 'Jaipur, Rajasthan')
    await user.type(screen.getByLabelText('Start date'), dateInDays(-1))
    await user.type(screen.getByLabelText('End date'), dateInDays(-3))
    await user.click(post())
    expect(screen.getByText(/must be different/i)).toBeInTheDocument()
    expect(screen.getByText(/start date cannot be in the past/i)).toBeInTheDocument()
    expect(screen.getByText(/end date cannot be before/i)).toBeInTheDocument()
  })

  it('uses India time for "today" and limits the pickers to today and a year ahead', async () => {
    renderApp('/trips/new')
    const start = await screen.findByLabelText('Start date')
    expect(start).toHaveAttribute('min', dateInDays(0))
    expect(start).toHaveAttribute('max', dateInDays(365))
    expect(screen.getByLabelText('End date')).toHaveAttribute('max', dateInDays(365))
  })

  it('hints at adding a train ticket on My trips, only while the travel mode is Train', async () => {
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    const hint = /add your train ticket on my trips/i
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Train' }))
    expect(screen.getByText(hint)).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Bus' }))
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
  })

  it('rejects a span over 30 days', async () => {
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    await fillValidTrip(user)
    await user.clear(screen.getByLabelText('End date'))
    await user.type(screen.getByLabelText('End date'), dateInDays(45))
    await user.click(post())
    expect(screen.getByText(/at most 30 days/i)).toBeInTheDocument()
  })

  it('posts the trip with numeric city ids and enum values, then shows my trips', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/trips`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 't1' }, { status: 201 })
      }),
      http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
    )
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    await fillValidTrip(user)
    await user.click(screen.getByRole('radio', { name: 'Train' }))
    await user.selectOptions(screen.getByLabelText('Looking for'), 'Women only')
    await user.type(screen.getByLabelText(/note/i), 'Early start')
    await user.click(post())
    expect(await screen.findByRole('heading', { name: /my trips/i })).toBeInTheDocument()
    expect(body).toEqual({
      sourceCityId: 1,
      destCityId: 2,
      dateFrom: dateInDays(10),
      dateTo: dateInDays(14),
      mode: 'TRAIN',
      lookingFor: 'WOMEN',
      note: 'Early start',
    })
  })

  describe('nearby places', () => {
    const NEARBY = 'Also show trips to places within 50 km'
    function captureBody() {
      const seen: { body?: Record<string, unknown> } = {}
      server.use(
        http.post(`${API}/trips`, async ({ request }) => {
          seen.body = (await request.json()) as Record<string, unknown>
          return HttpResponse.json({ id: 't1' }, { status: 201 })
        }),
        http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
      )
      return seen
    }

    it('is a switch that starts on, with a hint', async () => {
      renderApp('/trips/new')
      const nearby = await screen.findByRole('switch', { name: NEARBY })
      expect(nearby).toBeChecked()
      expect(nearby).toHaveAccessibleDescription(/e\.g\. Kullu or Kasol for a Manali trip/)
    })

    it('sends nothing about it when left on', async () => {
      const seen = captureBody()
      const user = userEvent.setup()
      renderApp('/trips/new')
      await screen.findByRole('heading', { name: /post a trip/i })
      await fillValidTrip(user)
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).not.toHaveProperty('includeNearby')
    })

    it('sends includeNearby false when it is switched off', async () => {
      const seen = captureBody()
      const user = userEvent.setup()
      renderApp('/trips/new')
      await screen.findByRole('heading', { name: /post a trip/i })
      await fillValidTrip(user)
      await user.click(screen.getByRole('switch', { name: NEARBY }))
      expect(screen.getByRole('switch', { name: NEARBY })).not.toBeChecked()
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).toMatchObject({ includeNearby: false })
    })
  })

  it('leaves the note out when it is empty', async () => {
    signedInAs({ ...completeUser, gender: 'MALE' }) // a woman's form starts on Women only
    let body: Record<string, unknown> = {}
    server.use(
      http.post(`${API}/trips`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 't1' }, { status: 201 })
      }),
      http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
    )
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    await fillValidTrip(user)
    await user.click(post())
    await screen.findByRole('heading', { name: /my trips/i })
    expect(body).not.toHaveProperty('note')
    expect(body).toMatchObject({ mode: 'BUS', lookingFor: 'ANY' })
  })

  it('explains the 10-open-trips limit and keeps the form filled', async () => {
    server.use(http.post(`${API}/trips`, () => HttpResponse.json({ message: 'limit' }, { status: 409 })))
    const user = userEvent.setup()
    renderApp('/trips/new')
    await screen.findByRole('heading', { name: /post a trip/i })
    await fillValidTrip(user)
    await user.click(post())
    expect(await screen.findByRole('alert')).toHaveTextContent('You already have 10 open trips')
    expect(screen.getByLabelText('Start date')).toHaveValue(dateInDays(10))
  })

  describe('date type', () => {
    async function open() {
      const user = userEvent.setup()
      renderApp('/trips/new')
      await screen.findByRole('heading', { name: /post a trip/i })
      return user
    }
    function captureTrip() {
      const seen: { body?: Record<string, unknown> } = {}
      server.use(
        http.post(`${API}/trips`, async ({ request }) => {
          seen.body = (await request.json()) as Record<string, unknown>
          return HttpResponse.json({ id: 't1' }, { status: 201 })
        }),
        http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
      )
      return seen
    }
    async function fillCities(user: Awaited<ReturnType<typeof open>>) {
      await pickCity(user, 'Leaving from', 'Ja', 'Jaipur, Rajasthan')
      await pickCity(user, 'Going to', 'Ma', 'Manali, Himachal Pradesh')
    }

    it('is a radio group with Fixed dates chosen, and the fixed fields showing', async () => {
      await open()
      const group = screen.getByRole('radiogroup', { name: /dates/i })
      expect(within(group).getAllByRole('radio').map((r) => (r as HTMLInputElement).labels?.[0].textContent?.trim())).toEqual(['Fixed dates', 'Any weekend', 'Anytime between'])
      expect(within(group).getByRole('radio', { name: 'Fixed dates' })).toBeChecked()
      expect(screen.getByLabelText('Start date')).toBeInTheDocument()
      expect(screen.queryByRole('radiogroup', { name: /weekend/i })).not.toBeInTheDocument()
    })

    it('Any weekend shows 1, 2 and 3 month chips and no date fields', async () => {
      const user = await open()
      await user.click(screen.getByRole('radio', { name: 'Any weekend' }))
      const chips = screen.getByRole('radiogroup', { name: /next/i })
      expect(within(chips).getAllByRole('radio').map((r) => (r as HTMLInputElement).labels?.[0].textContent?.trim())).toEqual(['1 month', '2 months', '3 months'])
      expect(screen.queryByLabelText('Start date')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('From')).not.toBeInTheDocument()
    })

    it('posts Any weekend as today until the end of the window, for the chosen months', async () => {
      const seen = captureTrip()
      const user = await open()
      await fillCities(user)
      await user.click(screen.getByRole('radio', { name: 'Any weekend' }))
      await user.click(screen.getByRole('radio', { name: '2 months' }))
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).toMatchObject({ dateFlex: 'WEEKENDS', dateFrom: dateInDays(0), dateTo: addMonths(dateInDays(0), 2) })
    })

    it('ends 3 months on the same day of the month, 92 days out at most', async () => {
      const seen = captureTrip()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2027-07-01T06:00:00Z')) // 1 Jul + 3 months is 92 days, the longest it gets
      const user = await open()
      await fillCities(user)
      await user.click(screen.getByRole('radio', { name: 'Any weekend' }))
      await user.click(screen.getByRole('radio', { name: '3 months' }))
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).toMatchObject({ dateFlex: 'WEEKENDS', dateFrom: '2027-07-01', dateTo: '2027-10-01' })
    })

    it('Anytime between shows From and To, allows 92 days, and posts dateFlex ANYTIME', async () => {
      const seen = captureTrip()
      const user = await open()
      await fillCities(user)
      await user.click(screen.getByRole('radio', { name: 'Anytime between' }))
      expect(screen.queryByLabelText('Start date')).not.toBeInTheDocument()
      await user.type(screen.getByLabelText('From'), dateInDays(10))
      await user.type(screen.getByLabelText('To'), dateInDays(102))
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).toMatchObject({ dateFlex: 'ANYTIME', dateFrom: dateInDays(10), dateTo: dateInDays(102) })
    })

    it('Anytime between rejects more than 92 days with a clear message', async () => {
      const seen = captureTrip()
      const user = await open()
      await fillCities(user)
      await user.click(screen.getByRole('radio', { name: 'Anytime between' }))
      await user.type(screen.getByLabelText('From'), dateInDays(10))
      await user.type(screen.getByLabelText('To'), dateInDays(103))
      await user.click(post())
      expect(screen.getByText('Pick a range of at most 92 days.')).toBeInTheDocument()
      expect(screen.getByLabelText('To')).toHaveFocus()
      expect(seen.body).toBeUndefined()
    })

    it('sends no dateFlex for fixed dates', async () => {
      const seen = captureTrip()
      const user = await open()
      await fillValidTrip(user)
      await user.click(post())
      await screen.findByRole('heading', { name: /my trips/i })
      expect(seen.body).not.toHaveProperty('dateFlex')
    })

    it('keeps Women only as the starting choice for a woman', async () => {
      await open()
      expect(screen.getByLabelText('Looking for')).toHaveValue('WOMEN')
    })
  })
})

describe('Post a trip after tapping Like in Browse', () => {
  const like = (over: Record<string, unknown> = {}) => ({
    tripId: 'liked1',
    name: 'Priya',
    destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
    dateFrom: dateInDays(30),
    dateTo: dateInDays(34),
    dateFlex: 'FIXED',
    group: false,
    ownerGender: 'MALE',
    ...over,
  })
  const open = (state: unknown = { like: like() }) => renderApp({ pathname: '/trips/new', state })
  const fillSource = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByRole('heading', { name: /post a trip/i })
    await pickCity(user, 'Leaving from', 'Ja', 'Jaipur, Rajasthan')
  }
  /** Serves the trip save, the swipe or join call and the Search page the person lands on. Records the order of calls. */
  function serveFlow(answer: () => Response = () => HttpResponse.json({ matched: false }, { status: 201 })) {
    const calls: string[] = []
    const bodies: Record<string, unknown> = {}
    server.use(
      http.post(`${API}/trips`, async ({ request }) => (calls.push('trip'), (bodies.trip = await request.json()), HttpResponse.json({ id: 'new1' }, { status: 201 }))),
      http.post(`${API}/trips/:id/swipes`, async ({ request, params }) => (calls.push(`swipe:${params.id}`), (bodies.like = await request.json()), answer())),
      http.post(`${API}/trips/:id/join-requests`, async ({ request, params }) => (calls.push(`join:${params.id}`), (bodies.join = await request.json()), answer())),
      http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('new1')])),
      http.get(`${API}/trips/:id/deck`, () => HttpResponse.json({ items: [], hasMore: false })),
    )
    return { calls, bodies }
  }
  const failWith = (status: number, message = 'x') => () => HttpResponse.json({ statusCode: status, message }, { status })

  beforeEach(() => {
    signedInAs({ ...completeUser, verificationStatus: 'APPROVED' })
    mockCities()
  })

  describe('prefill', () => {
    it('fills the destination and the dates, keeps Fixed, and sets Looking for to Anyone even for a woman', async () => {
      open()
      expect(await screen.findByLabelText('Going to')).toHaveValue('Manali, Himachal Pradesh')
      expect(screen.getByRole('radio', { name: 'Fixed dates' })).toBeChecked()
      expect(screen.getByLabelText('Start date')).toHaveValue(dateInDays(30))
      expect(screen.getByLabelText('End date')).toHaveValue(dateInDays(34))
      expect(screen.getByLabelText('Looking for')).toHaveValue('ANY')
      expect(screen.getByLabelText('Leaving from')).toHaveValue('')
    })

    it('keeps the woman\'s Women only default when the liked trip\'s owner is a woman', async () => {
      open({ like: like({ ownerGender: 'FEMALE' }) })
      await screen.findByLabelText('Going to')
      expect(screen.getByLabelText('Looking for')).toHaveValue('WOMEN')
    })

    it('keeps Anyone for a man, whoever the owner is', async () => {
      signedInAs({ ...completeUser, gender: 'MALE', verificationStatus: 'APPROVED' })
      open({ like: like({ ownerGender: 'FEMALE' }) })
      await screen.findByLabelText('Going to')
      expect(screen.getByLabelText('Looking for')).toHaveValue('ANY')
    })

    it('uses Anyone for a group, even for a woman', async () => {
      open({ like: like({ ownerGender: 'FEMALE', group: true }) })
      await screen.findByLabelText('Going to')
      expect(screen.getByLabelText('Looking for')).toHaveValue('ANY')
    })

    it.each(['WEEKENDS', 'ANYTIME'])('turns a %s trip into "Anytime between" from its start to its end', async (flex) => {
      open({ like: like({ dateFlex: flex }) })
      await screen.findByLabelText('Going to')
      expect(screen.getByRole('radio', { name: 'Anytime between' })).toBeChecked()
      expect(screen.getByLabelText('From')).toHaveValue(dateInDays(30))
      expect(screen.getByLabelText('To')).toHaveValue(dateInDays(34))
    })

    it('starts a flexible trip that began in the past today, so the dates pass the form checks', async () => {
      const seen = serveFlow()
      const user = userEvent.setup()
      open({ like: like({ dateFlex: 'ANYTIME', dateFrom: dateInDays(-20), dateTo: dateInDays(40) }) })
      await fillSource(user)
      expect(screen.getByLabelText('From')).toHaveValue(dateInDays(0))
      await user.click(post())
      await vi.waitFor(() => expect(seen.calls).toContain('trip'))
      expect(seen.bodies.trip).toMatchObject({ dateFrom: dateInDays(0), dateTo: dateInDays(40), dateFlex: 'ANYTIME', lookingFor: 'ANY' })
    })

    it('does not use the state for a guest', async () => {
      localStorage.clear()
      server.resetHandlers()
      open()
      expect(await screen.findByRole('heading', { name: /post a trip/i })).toBeInTheDocument()
      expect(screen.getByLabelText('Going to')).toHaveValue('')
      expect(screen.queryByText(/we send the like|can't send this like/i)).not.toBeInTheDocument()
    })

    it('says up front that the like will be sent after the trip is posted', async () => {
      open()
      expect(await screen.findByText("After you post, we send your like to Priya's trip.")).toBeInTheDocument()
    })

    it('says up front when the ID is not verified, so the like cannot be sent', async () => {
      signedInAs({ ...completeUser, verificationStatus: 'PENDING' })
      open()
      expect(await screen.findByText("Your ID isn't verified, so we can't send this like. Your trip will still be posted.")).toBeInTheDocument()
    })

    it('shows no like note when the form is opened normally', async () => {
      renderApp('/trips/new')
      await screen.findByRole('heading', { name: /post a trip/i })
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  describe('like after save', () => {
    it('saves the trip, then likes the trip with the NEW trip id, then opens Search with the notice', async () => {
      const seen = serveFlow()
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText("Trip posted. You liked Priya's trip.")).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip', 'swipe:new1'])
      expect(seen.bodies.like).toEqual({ targetTripId: 'liked1', action: 'LIKE' })
      expect(seen.bodies.trip).toMatchObject({ destCityId: 2, lookingFor: 'ANY' })
    })

    it('shows the notice only once: it is gone after the page is left and opened again', async () => {
      serveFlow()
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      await screen.findByText("Trip posted. You liked Priya's trip.")
      await user.click(screen.getByRole('link', { name: 'Home' }))
      await screen.findByText(/hi, asha/i)
      await user.click(screen.getByRole('link', { name: 'Find' }))
      await screen.findByLabelText('Your trip')
      expect(screen.queryByText("Trip posted. You liked Priya's trip.")).not.toBeInTheDocument()
    })

    it('a match says so and links to Chats', async () => {
      serveFlow(() => HttpResponse.json({ matched: true, requestId: 'r1' }, { status: 201 }))
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText("Trip posted. You liked Priya's trip. It's a match")).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Open Chats' })).toHaveAttribute('href', '/requests')
    })

    it('for a group trip, asks to join with the new trip id and says the host decides', async () => {
      const seen = serveFlow(() => HttpResponse.json({ status: 'PENDING' }, { status: 201 }))
      const user = userEvent.setup()
      open({ like: like({ group: true }) })
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText("Trip posted. You asked to join Priya's group. Priya will decide.")).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip', 'join:new1'])
      expect(seen.bodies.join).toEqual({ targetTripId: 'liked1' })
    })

    it('an unverified user: posts the trip, makes no like call, and links to Verify', async () => {
      signedInAs({ ...completeUser, verificationStatus: 'NONE' })
      const seen = serveFlow()
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText('Trip posted. Verify your ID to like travellers')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Verify now' })).toHaveAttribute('href', '/verify')
      expect(seen.calls).toEqual(['trip'])
    })

    it.each([
      [403, 'Trip posted. Verify your ID to like travellers'],
      [404, "Trip posted, but Priya's trip no longer matches it, so the like was not sent."],
      [409, "Trip posted, but Priya's trip no longer matches it, so the like was not sent."],
      [429, 'Trip posted, but you have liked too many trips today. Try again tomorrow.'],
    ])('a %i answer keeps the trip and says: %s', async (status, message) => {
      const seen = serveFlow(failWith(status))
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip', 'swipe:new1'])
      expect(screen.queryByText(/could not|went wrong/i)).not.toBeInTheDocument()
    })

    it.each([
      [429, 'Trip posted, but you have asked to join too many groups today. Try again tomorrow.'],
      [409, "Trip posted, but Priya's group is full, so the request was not sent."],
      [404, "Trip posted, but Priya's trip no longer matches it, so the like was not sent."],
      [403, 'Trip posted. Verify your ID to like travellers'],
    ])('a group join answered %i keeps the trip and says: %s', async (status, message) => {
      const seen = serveFlow(failWith(status))
      const user = userEvent.setup()
      open({ like: like({ group: true }) })
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip', 'join:new1'])
    })

    it('a network error keeps the trip and says where to find the person', async () => {
      const seen = serveFlow(() => HttpResponse.error())
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByText("Trip posted, but the like didn't go through; find Priya in this trip's list.")).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip', 'swipe:new1'])
    })

    it('makes no like call when saving the trip fails, and shows the form error', async () => {
      const liked = vi.fn()
      server.use(
        http.post(`${API}/trips`, () => HttpResponse.json({ statusCode: 400, message: 'Bad dates' }, { status: 400 })),
        http.post(`${API}/trips/:id/swipes`, () => (liked(), HttpResponse.json({ matched: false }, { status: 201 }))),
      )
      const user = userEvent.setup()
      open()
      await fillSource(user)
      await user.click(post())
      expect(await screen.findByRole('alert')).toHaveTextContent('Bad dates')
      expect(liked).not.toHaveBeenCalled()
    })

    it('a normal post (no like) still opens My trips', async () => {
      const seen = serveFlow()
      const user = userEvent.setup()
      renderApp('/trips/new')
      await screen.findByRole('heading', { name: /post a trip/i })
      await fillValidTrip(user)
      await user.click(post())
      expect(await screen.findByRole('heading', { name: /my trips/i })).toBeInTheDocument()
      expect(seen.calls).toEqual(['trip'])
    })
  })
})
