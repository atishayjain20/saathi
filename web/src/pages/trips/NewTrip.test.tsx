import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, dateInDays, mockCities, renderApp, signedInAs } from '../../test/utils'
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
