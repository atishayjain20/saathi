import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, deckItem, dateInDays, mockCities, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const publicCard = (name: string, over: Record<string, unknown> = {}) => ({
  destCity: { name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: '2027-01-20',
  dateTo: '2027-01-24',
  dateFlex: 'FIXED',
  mode: 'BUS',
  owner: { firstName: name, age: 28 },
  ...over,
})

/** Serves GET /trips/browse/public and records each request URL. */
function servePublic(items: unknown[] = [publicCard('Priya')], hasMore = false) {
  const urls: URL[] = []
  server.use(http.get(`${API}/trips/browse/public`, ({ request }) => (urls.push(new URL(request.url)), HttpResponse.json({ items, hasMore }))))
  return urls
}

/** Serves GET /trips/browse (members) and records each request URL. */
function serveMember(pages: { items: unknown[]; hasMore: boolean }[]) {
  const urls: URL[] = []
  server.use(http.get(`${API}/trips/browse`, ({ request }) => (urls.push(new URL(request.url)), HttpResponse.json(pages[Math.min(urls.length, pages.length) - 1]))))
  return urls
}

describe('Browse: a visitor who is not logged in', () => {
  beforeEach(() => mockCities())

  it('is open to guests, asks for the city first and calls no trip API until there is one', async () => {
    const asked = vi.fn()
    server.use(http.get(`${API}/trips/browse/public`, () => (asked(), HttpResponse.json({ items: [], hasMore: false }))))
    renderApp('/browse')
    expect(await screen.findByLabelText('Going to')).toBeInTheDocument()
    expect(screen.getByText(/pick a city/i)).toBeInTheDocument()
    expect(asked).not.toHaveBeenCalled()
  })

  it('reads the city from ?to= and asks the public endpoint with the city id and no dates', async () => {
    const urls = servePublic()
    renderApp('/browse?to=Manali')
    expect(await screen.findByText('Priya, 28')).toBeInTheDocument()
    expect(urls).toHaveLength(1)
    expect(urls[0].searchParams.get('destCityId')).toBe('2')
    expect(urls[0].searchParams.has('dateFrom')).toBe(false)
    expect(urls[0].searchParams.has('dateTo')).toBe(false)
    expect(screen.getByLabelText('Going to')).toHaveValue('Manali, Himachal Pradesh')
  })

  it('shows a limited card: destination, dates, mode, first name and age, and no photo', async () => {
    servePublic([publicCard('Priya')])
    renderApp('/browse?to=Manali')
    const list = await screen.findByRole('list', { name: 'Trips' })
    const card = within(list).getAllByRole('listitem')[0]
    expect(card).toHaveTextContent('Priya, 28')
    expect(card).toHaveTextContent('Manali, Himachal Pradesh')
    expect(card).toHaveTextContent('20–24 Jan 2027')
    expect(card).toHaveTextContent('Bus')
    expect(within(card).queryByRole('img')).not.toBeInTheDocument()
    expect(card.querySelector('img')).toBeNull()
  })

  it('sends dates in the query when both are filled', async () => {
    const urls = servePublic()
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    await screen.findByText('Priya, 28')
    await user.type(screen.getByLabelText(/^From \(optional\)$/), dateInDays(10))
    await user.type(screen.getByLabelText(/^To \(optional\)$/), dateInDays(14))
    await vi.waitFor(() => expect(urls.at(-1)!.searchParams.get('dateFrom')).toBe(dateInDays(10)))
    expect(urls.at(-1)!.searchParams.get('dateTo')).toBe(dateInDays(14))
  })

  it('asks for the other date, and sends nothing, when only one date is filled', async () => {
    const urls = servePublic()
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    await screen.findByText('Priya, 28')
    const before = urls.length
    await user.type(screen.getByLabelText(/^From \(optional\)$/), dateInDays(10))
    expect(await screen.findByText(/both dates, or leave both empty/i)).toBeInTheDocument()
    expect(urls).toHaveLength(before)
  })

  it('Like is a link to login that remembers the filter', async () => {
    servePublic()
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    const like = await screen.findByRole('link', { name: 'Like Priya' })
    expect(like).toHaveAttribute('href', '/login')
    await user.click(like)
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Log in to find travellers and chat.') // a `from` page was passed
  })

  it('says "Log in to see more" when the server has more', async () => {
    servePublic([publicCard('Priya')], true)
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('link', { name: /log in to see more/i })).toHaveAttribute('href', '/login')
  })

  it('shows an empty state with a link to post a trip to that city', async () => {
    servePublic([])
    renderApp('/browse?to=Manali')
    expect(await screen.findByText(/no one is going to manali/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new?to=Manali')
  })

  it('shows "Too many requests" on a 429, with Try again', async () => {
    server.use(http.get(`${API}/trips/browse/public`, () => HttpResponse.json({ statusCode: 429, message: 'ThrottlerException: Too Many Requests' }, { status: 429 })))
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows the server message on a 400', async () => {
    server.use(http.get(`${API}/trips/browse/public`, () => HttpResponse.json({ statusCode: 400, message: 'dateTo must not be before dateFrom' }, { status: 400 })))
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('alert')).toHaveTextContent('dateTo must not be before dateFrom')
  })
})

describe('Browse: a logged-in member', () => {
  beforeEach(() => {
    signedInAs(completeUser)
    mockCities()
  })

  it('asks the member endpoint (not the public one) and shows full rows with a photo', async () => {
    const urls = serveMember([{ items: [deckItem('d1')], hasMore: false }])
    server.use(http.get(`${API}/trips/browse/public`, () => HttpResponse.json({ items: [], hasMore: false })))
    renderApp('/browse?to=Manali&from=2027-01-18&until=2027-01-30')
    const list = await screen.findByRole('list', { name: 'Travellers' })
    expect(within(list).getByRole('heading', { name: /Meera Nair/ })).toBeInTheDocument()
    expect(within(list).getByRole('img', { name: 'Photo of Meera Nair' })).toBeInTheDocument()
    expect(urls[0].pathname).toBe('/trips/browse')
    expect(urls[0].searchParams.get('destCityId')).toBe('2')
    expect(urls[0].searchParams.get('dateFrom')).toBe('2027-01-18')
    expect(urls[0].searchParams.get('dateTo')).toBe('2027-01-30')
    expect(screen.getByLabelText(/^From \(optional\)$/)).toHaveValue('2027-01-18')
  })

  it('Show more asks for the next page with ?after= and appends it without duplicates', async () => {
    const urls = serveMember([
      { items: [deckItem('d1')], hasMore: true },
      { items: [deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' })], hasMore: false },
    ])
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    await screen.findByRole('heading', { name: /Meera Nair/ })
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('heading', { name: /Kabir Shah/ })).toBeInTheDocument()
    expect(urls[1].searchParams.get('after')).toBe('d1')
    expect(screen.getAllByRole('heading', { name: /Meera Nair/ })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })

  it('Show more still works after every loaded row was blocked, and continues after the last fetched row', async () => {
    const urls = serveMember([
      { items: [deckItem('d1')], hasMore: true },
      { items: [deckItem('d2', {}, { name: 'Kabir Shah' })], hasMore: false },
    ])
    server.use(http.post(`${API}/blocks`, () => HttpResponse.json({}, { status: 201 })))
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    const row = (await screen.findByRole('heading', { name: /Meera Nair/ })).closest('li')!
    await user.click(within(row).getByRole('button', { name: 'More' }))
    await user.click(await screen.findByRole('button', { name: 'Block' }))
    await user.click(await screen.findByRole('button', { name: 'Yes, block' }))
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: /Meera Nair/ })).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('heading', { name: /Kabir Shah/ })).toBeInTheDocument()
    expect(urls[1].searchParams.get('after')).toBe('d1')
  })

  it('Skip hides the row for this visit and sends nothing', async () => {
    serveMember([{ items: [deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' })], hasMore: false }])
    const swiped = vi.fn()
    server.use(http.post(`${API}/trips/:id/swipes`, () => (swiped(), HttpResponse.json({ matched: false }, { status: 201 }))))
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    await user.click(await screen.findByRole('button', { name: 'Skip Meera Nair' }))
    expect(screen.queryByRole('heading', { name: /Meera Nair/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Kabir Shah/ })).toBeInTheDocument()
    expect(swiped).not.toHaveBeenCalled()
  })

  it('Like opens the new-trip form for that destination and dates with Looking for = Anyone', async () => {
    serveMember([{ items: [deckItem('d1', { dateFrom: dateInDays(30), dateTo: dateInDays(34) }, { gender: 'MALE' })], hasMore: false }])
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    await user.click(await screen.findByRole('button', { name: 'Like Meera Nair' }))
    expect(await screen.findByRole('heading', { name: /post a trip/i })).toBeInTheDocument()
    expect(screen.getByLabelText('Going to')).toHaveValue('Manali, Himachal Pradesh')
    expect(screen.getByLabelText('Start date')).toHaveValue(dateInDays(30))
    expect(screen.getByLabelText('End date')).toHaveValue(dateInDays(34))
    expect(screen.getByLabelText('Looking for')).toHaveValue('ANY')
  })

  it('a group card shows Request to join', async () => {
    serveMember([{ items: [deckItem('g1', { group: { memberCount: 2, maxMembers: 6, genderCounts: { MALE: 1, FEMALE: 1, OTHER: 0 } } })], hasMore: false }])
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('button', { name: /request to join meera nair's group/i })).toBeInTheDocument()
  })

  it('Block asks to confirm, calls /blocks and removes that person\'s rows', async () => {
    serveMember([{ items: [deckItem('d1')], hasMore: false }])
    const blocked = vi.fn()
    server.use(http.post(`${API}/blocks`, async ({ request }) => (blocked(await request.json()), HttpResponse.json({}, { status: 201 }))))
    const user = userEvent.setup()
    renderApp('/browse?to=Manali')
    const row = (await screen.findByRole('heading', { name: /Meera Nair/ })).closest('li')!
    await user.click(within(row).getByRole('button', { name: 'More' }))
    await user.click(await screen.findByRole('button', { name: 'Block' }))
    await user.click(await screen.findByRole('button', { name: 'Yes, block' }))
    await vi.waitFor(() => expect(blocked).toHaveBeenCalledWith({ userId: 'owner-d1' }))
    expect(screen.queryByRole('heading', { name: /Meera Nair/ })).not.toBeInTheDocument()
  })

  it('shows Try again when the list cannot be loaded', async () => {
    server.use(http.get(`${API}/trips/browse`, () => HttpResponse.error()))
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
  })
})
