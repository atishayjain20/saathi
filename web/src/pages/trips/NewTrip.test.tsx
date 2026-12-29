import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, dateInDays, mockCities, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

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
})
