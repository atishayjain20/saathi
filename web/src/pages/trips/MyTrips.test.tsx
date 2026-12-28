import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const trip = (id: string, over = {}) => ({
  id,
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: '2027-01-20',
  dateTo: '2027-01-25T00:00:00.000Z',
  mode: 'TRAIN',
  lookingFor: 'WOMEN',
  note: 'Early start',
  status: 'OPEN',
  ...over,
})

describe('My trips', () => {
  beforeEach(() => signedInAs(completeUser))

  it('lists trips in the order given, with readable dates and labels', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([trip('t1'), trip('t2', { mode: 'BIKE', lookingFor: 'ANY', status: 'CLOSED', note: null })])))
    renderApp('/trips')
    const articles = await screen.findAllByRole('article')
    expect(articles).toHaveLength(2)
    expect(articles[0]).toHaveTextContent('Jaipur → Manali')
    expect(articles[0]).toHaveTextContent('20–25 Jan 2027')
    expect(articles[0]).toHaveTextContent('Train')
    expect(articles[0]).toHaveTextContent('Women only')
    expect(articles[0]).toHaveTextContent('Early start')
    expect(within(articles[0]).getByRole('button', { name: /close trip/i })).toBeInTheDocument()
    expect(articles[1]).toHaveTextContent('Closed')
    expect(within(articles[1]).queryByRole('button', { name: /close trip/i })).not.toBeInTheDocument()
  })

  it('shows a trip past its end date as closed, though nobody closed it', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([trip('t1', { dateFrom: '2026-01-01', dateTo: '2026-01-05T00:00:00.000Z' })])))
    renderApp('/trips')
    const [article] = await screen.findAllByRole('article')
    expect(article).toHaveTextContent('Closed')
    expect(within(article).queryByRole('button', { name: /close trip/i })).not.toBeInTheDocument()
    expect(within(article).queryByRole('link', { name: /find companions/i })).not.toBeInTheDocument()
  })

  it('links each open trip to its deck, and a closed trip to nothing', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([trip('t1'), trip('t2', { status: 'CLOSED' })])))
    renderApp('/trips')
    const articles = await screen.findAllByRole('article')
    expect(within(articles[0]).getByRole('link', { name: /find companions/i })).toHaveAttribute('href', '/search?trip=t1')
    expect(within(articles[1]).queryByRole('link', { name: /find companions/i })).not.toBeInTheDocument()
  })

  it('closes a trip', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([trip('t1')])))
    const close = vi.fn()
    server.use(http.post(`${API}/trips/t1/close`, () => (close(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: /close trip/i }))
    expect(close).not.toHaveBeenCalled() // asks first
    await user.click(screen.getByRole('button', { name: /yes, close trip/i }))
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /close trip/i })).not.toBeInTheDocument())
    expect(close).toHaveBeenCalledOnce()
    expect(screen.getByRole('article')).toHaveTextContent('Closed')
  })

  it('does nothing when the user backs out of closing a trip', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([trip('t1')])))
    const close = vi.fn()
    server.use(http.post(`${API}/trips/t1/close`, () => (close(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: /close trip/i }))
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.getByRole('button', { name: /close trip/i })).toBeInTheDocument()
    expect(close).not.toHaveBeenCalled()
  })

  it('invites the user to post a first trip when there are none', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([])))
    renderApp('/trips')
    expect(await screen.findByText(/have not posted any trips/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
  })
})
