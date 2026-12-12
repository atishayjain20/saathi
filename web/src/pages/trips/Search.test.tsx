import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { render } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { AuthProvider } from '../../auth'
import { AppRoutes } from '../../App'
import { API, completeUser, dateInDays, mockCities, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const owner = (over = {}) => ({
  id: 'o1',
  name: 'Meera Nair',
  age: 29,
  gender: 'FEMALE',
  homeCity: { id: 3, name: 'Pune', state: 'Maharashtra' },
  languages: ['English', 'Hindi'],
  photoUrl: `${API}/photos/o1.jpg`,
  verified: true,
  ...over,
})
const item = (id: string, over = {}, ownerOver = {}) => ({
  id,
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: '2027-01-20',
  dateTo: '2027-01-24',
  mode: 'BUS',
  lookingFor: 'ANY',
  note: 'Window seat please',
  owner: owner(ownerOver),
  ...over,
})

const query = (dateFrom = '2027-01-20', dateTo = '2027-01-25') =>
  `/search?sourceCityId=1&sourceCityName=Jaipur&sourceCityState=Rajasthan&destCityId=2&destCityName=Manali&destCityState=Himachal+Pradesh&dateFrom=${dateFrom}&dateTo=${dateTo}&lookingFor=ANY`

describe('Find travellers', () => {
  beforeEach(() => {
    signedInAs(completeUser)
    mockCities()
  })

  it('submits the search, keeps it in the URL query, and sends the contract parameters', async () => {
    let url = new URL('http://x')
    server.use(
      http.get(`${API}/trips/search`, ({ request }) => {
        url = new URL(request.url)
        return HttpResponse.json({ items: [item('s1')], page: 1, hasMore: false })
      }),
    )
    const user = userEvent.setup()
    renderApp('/search')
    await user.type(await screen.findByLabelText('Leaving from'), 'Ja')
    await user.click(await screen.findByRole('option', { name: 'Jaipur, Rajasthan' }))
    await user.type(screen.getByLabelText('Going to'), 'Ma')
    await user.click(await screen.findByRole('option', { name: 'Manali, Himachal Pradesh' }))
    await user.type(screen.getByLabelText('Start date'), dateInDays(10))
    await user.type(screen.getByLabelText('End date'), dateInDays(12))
    await user.selectOptions(screen.getByLabelText('Looking for'), 'Women only')
    await user.click(screen.getByRole('button', { name: /^search$/i }))
    expect(await screen.findByRole('article')).toBeInTheDocument()
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sourceCityId: '1',
      destCityId: '2',
      dateFrom: dateInDays(10),
      dateTo: dateInDays(12),
      lookingFor: 'WOMEN',
      page: '1',
    })
  })

  it('checks the form before searching', async () => {
    const searched = vi.fn()
    server.use(http.get(`${API}/trips/search`, () => (searched(), HttpResponse.json({ items: [], page: 1, hasMore: false }))))
    const user = userEvent.setup()
    renderApp('/search')
    await user.click(await screen.findByRole('button', { name: /^search$/i }))
    expect(screen.getByText(/pick the city you are leaving from/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Leaving from')).toHaveFocus()
    expect(searched).not.toHaveBeenCalled()
  })

  it('runs the search again from the URL after a reload, and refills the form', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [item('s1')], page: 1, hasMore: false })))
    renderApp(query())
    expect(await screen.findByRole('article')).toBeInTheDocument()
    expect(screen.getByLabelText('Leaving from')).toHaveValue('Jaipur, Rajasthan')
    expect(screen.getByLabelText('End date')).toHaveValue('2027-01-25')
  })

  it('shows what a traveller needs to decide: photo, name, age, gender, city, languages, dates, mode, note', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [item('s1')], page: 1, hasMore: false })))
    renderApp(query())
    const card = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(within(card).getByRole('img', { name: /meera nair/i })).toHaveAttribute('src', `${API}/photos/o1.jpg`)
    for (const text of ['29', 'Female', 'Pune, Maharashtra', 'English, Hindi', '20 Jan 2027 to 24 Jan 2027', 'Bus', 'Window seat please', 'Verified']) {
      expect(card).toHaveTextContent(text)
    }
    expect(within(card).getByRole('button', { name: /send request/i })).toBeEnabled()
  })

  it('shows the Verified badge only for verified travellers', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [item('s1', {}, { verified: false, name: 'New Nina' })], page: 1, hasMore: false })))
    renderApp(query())
    expect(await screen.findByRole('article', { name: 'New Nina' })).not.toHaveTextContent('Verified')
  })

  it('loads more results with page=2 and appends them', async () => {
    const pages: string[] = []
    server.use(
      http.get(`${API}/trips/search`, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page')!
        pages.push(page)
        return page === '1'
          ? HttpResponse.json({ items: [item('s1', {}, { name: 'First Fiona' })], page: 1, hasMore: true })
          : HttpResponse.json({ items: [item('s2', {}, { name: 'Second Sana' })], page: 2, hasMore: false })
      }),
    )
    renderApp(query())
    await screen.findByRole('article', { name: 'First Fiona' })
    await userEvent.click(screen.getByRole('button', { name: /load more/i }))
    expect(await screen.findByRole('article', { name: 'Second Sana' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'First Fiona' })).toBeInTheDocument()
    expect(pages).toEqual(['1', '2'])
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument()
  })

  it('does not show the old results while a new search is loading', async () => {
    server.use(
      http.get(`${API}/trips/search`, async ({ request }) => {
        if (new URL(request.url).searchParams.get('dateTo') === '2027-01-25') {
          return HttpResponse.json({ items: [item('s1', {}, { name: 'First Fiona' })], page: 1, hasMore: false })
        }
        await delay(100)
        return HttpResponse.json({ items: [item('s2', {}, { name: 'Second Sana' })], page: 1, hasMore: false })
      }),
    )
    const user = userEvent.setup()
    renderApp(query())
    await screen.findByRole('article', { name: 'First Fiona' })
    await user.clear(screen.getByLabelText('End date'))
    await user.type(screen.getByLabelText('End date'), '2027-01-30')
    await user.click(screen.getByRole('button', { name: /^search$/i }))
    expect(screen.queryByRole('article', { name: 'First Fiona' })).not.toBeInTheDocument()
    expect(screen.getByText(/searching/i)).toBeInTheDocument()
    expect(await screen.findByRole('article', { name: 'Second Sana' })).toBeInTheDocument()
  })

  it('drops a Load more response that arrives after the search changed', async () => {
    server.use(
      http.get(`${API}/trips/search`, async ({ request }) => {
        const params = new URL(request.url).searchParams
        if (params.get('dateTo') === '2027-01-30') return HttpResponse.json({ items: [item('n1', {}, { name: 'New Nisha' })], page: 1, hasMore: false })
        if (params.get('page') === '2') {
          await delay(150) // slower than the user starting a new search
          return HttpResponse.json({ items: [item('s2', {}, { name: 'Late Leela' })], page: 2, hasMore: false })
        }
        return HttpResponse.json({ items: [item('s1', {}, { name: 'First Fiona' })], page: 1, hasMore: true })
      }),
    )
    const user = userEvent.setup()
    renderApp(query())
    await screen.findByRole('article', { name: 'First Fiona' })
    await user.click(screen.getByRole('button', { name: /load more/i }))
    await user.clear(screen.getByLabelText('End date'))
    await user.type(screen.getByLabelText('End date'), '2027-01-30')
    await user.click(screen.getByRole('button', { name: /^search$/i }))
    expect(await screen.findByRole('article', { name: 'New Nisha' })).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(screen.getByRole('article', { name: 'New Nisha' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Late Leela' })).not.toBeInTheDocument()
    expect(screen.queryByText(/searching/i)).not.toBeInTheDocument()
  })

  it('follows the browser Back button: the form and results return to the earlier search', async () => {
    server.use(
      http.get(`${API}/trips/search`, ({ request }) =>
        HttpResponse.json({ items: [item('s1', {}, { name: new URL(request.url).searchParams.get('dateTo') === '2027-01-25' ? 'Early Esha' : 'Later Lata' })], page: 1, hasMore: false }),
      ),
    )
    function Back() {
      const navigate = useNavigate()
      return <button type="button" onClick={() => navigate(-1)}>test-back</button>
    }
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[query()]}>
        <AuthProvider>
          <AppRoutes />
          <Back />
        </AuthProvider>
      </MemoryRouter>,
    )
    await screen.findByRole('article', { name: 'Early Esha' })
    await user.clear(screen.getByLabelText('End date'))
    await user.type(screen.getByLabelText('End date'), '2027-01-30')
    await user.click(screen.getByRole('button', { name: /^search$/i }))
    await screen.findByRole('article', { name: 'Later Lata' })
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(await screen.findByRole('article', { name: 'Early Esha' })).toBeInTheDocument()
    expect(screen.getByLabelText('End date')).toHaveValue('2027-01-25')
  })

  it('shows "Unnamed user" when an owner has no name', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [item('s1', {}, { name: null })], page: 1, hasMore: false })))
    renderApp(query())
    expect(await screen.findByRole('article', { name: 'Unnamed user' })).toBeInTheDocument()
  })

  it('limits the date pickers to a year ahead', async () => {
    renderApp('/search')
    expect(await screen.findByLabelText('Start date')).toHaveAttribute('max', dateInDays(365))
    expect(screen.getByLabelText('End date')).toHaveAttribute('max', dateInDays(365))
  })

  it('suggests posting a trip when nobody matches', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [], page: 1, hasMore: false })))
    renderApp(query())
    expect(await screen.findByText(/no travellers found/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
  })

  it('shows an error with a retry when the search fails', async () => {
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.error()))
    renderApp(query())
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
  })
})

describe('Send a request from a search result', () => {
  beforeEach(() => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [item('s1')], page: 1, hasMore: false })))
  })

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    renderApp(query())
    const card = await screen.findByRole('article', { name: 'Meera Nair' })
    await user.click(within(card).getByRole('button', { name: /send request/i }))
    return { card, dialog: await screen.findByRole('dialog', { name: /send a request to meera nair/i }) }
  }

  it('asks for an optional message of at most 300 characters, posts it, and the card then says "Request sent"', async () => {
    let seen: { url: string; body: unknown } = { url: '', body: null }
    server.use(
      http.post(`${API}/trips/:id/requests`, async ({ request }) => {
        seen = { url: request.url, body: await request.json() }
        return HttpResponse.json({ id: 'r1', status: 'PENDING' }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    const { card, dialog } = await openDialog(user)
    const message = within(dialog).getByLabelText(/message \(optional\)/i)
    expect(message).toHaveAttribute('maxlength', '300')
    expect(message).toHaveFocus()
    await user.type(message, 'Can I join you?')
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(new URL(seen.url).pathname).toBe('/trips/s1/requests')
    expect(seen.body).toEqual({ message: 'Can I join you?' })
    expect(within(card).getByText('Request sent')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /send request/i })).not.toBeInTheDocument()
  })

  it('sends no message field when the box is empty', async () => {
    let body: unknown
    server.use(http.post(`${API}/trips/:id/requests`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ id: 'r1' }, { status: 201 }))))
    const user = userEvent.setup()
    const { dialog } = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(body).toEqual({})
  })

  it.each([
    [403, 'Verify your ID before sending requests'],
    [409, 'You have already sent a request for this trip'],
    [429, 'You have reached the daily limit of requests'],
    [404, 'Trip not found'],
  ])('shows the server message and keeps the dialog open when the answer is %i', async (status, message) => {
    server.use(http.post(`${API}/trips/:id/requests`, () => HttpResponse.json({ statusCode: status, message }, { status })))
    const user = userEvent.setup()
    const { card, dialog } = await openDialog(user)
    await user.type(within(dialog).getByLabelText(/message/i), 'Hi')
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message)
    expect(within(dialog).getByLabelText(/message/i)).toHaveValue('Hi')
    expect(within(card).queryByText('Request sent')).not.toBeInTheDocument()
  })

  it('disables Send while posting', async () => {
    server.use(http.post(`${API}/trips/:id/requests`, async () => (await delay(100), HttpResponse.json({ id: 'r1' }, { status: 201 }))))
    const user = userEvent.setup()
    const { card, dialog } = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled()
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(within(card).getByText('Request sent')).toBeInTheDocument()
  })

  it('still closes with Escape after a failed send, when the disabled Send button has dropped focus', async () => {
    server.use(http.post(`${API}/trips/:id/requests`, () => HttpResponse.json({ statusCode: 403, message: 'Verify your ID before sending requests' }, { status: 403 })))
    const user = userEvent.setup()
    const { dialog } = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))
    await within(dialog).findByRole('alert')
    ;(document.activeElement as HTMLElement).blur()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes with Escape and gives focus back to the Send request button', async () => {
    const user = userEvent.setup()
    const { card } = await openDialog(user)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /send request/i })).toHaveFocus()
  })
})
