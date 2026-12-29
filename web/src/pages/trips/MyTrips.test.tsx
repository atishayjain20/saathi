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

  describe('group trips', () => {
    const group = (over = {}) => ({ memberCount: 3, pendingCount: 0, ...over })
    const serveTrips = (...trips: unknown[]) => server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json(trips)))

    it('offers "Make it a group trip" on an open solo trip, asks first, and says what it means', async () => {
      serveTrips(trip('t1'))
      const made = vi.fn()
      server.use(http.post(`${API}/trips/t1/group`, () => (made(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/trips')
      await user.click(await screen.findByRole('button', { name: 'Make it a group trip' }))
      const dialog = await screen.findByRole('dialog', { name: /make it a group trip/i })
      for (const text of ['Up to 6 people including you', 'Travellers going to Manali on these dates can ask to join', 'you approve each one', 'one group chat', 'cannot turn it back', 'your own deck for this trip turns off']) {
        expect(dialog.textContent!.toLowerCase()).toContain(text.toLowerCase())
      }
      expect(made).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(made).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Make it a group trip' })).toHaveFocus()
    })

    it('confirming makes the trip a group: chip, "Open group" in place of "Find companions", and focus on the new link', async () => {
      serveTrips(trip('t1'))
      const made = vi.fn()
      server.use(http.post(`${API}/trips/t1/group`, () => (made(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/trips')
      await user.click(await screen.findByRole('button', { name: 'Make it a group trip' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, make it a group' }))
      const article = await screen.findByRole('article')
      await vi.waitFor(() => expect(within(article).getByRole('link', { name: 'Open group' })).toHaveAttribute('href', '/groups/t1'))
      expect(made).toHaveBeenCalledOnce()
      expect(article).toHaveTextContent('Group · 1 of 6')
      expect(within(article).queryByRole('link', { name: /find companions/i })).not.toBeInTheDocument()
      expect(within(article).queryByRole('button', { name: 'Make it a group trip' })).not.toBeInTheDocument()
      expect(within(article).getByRole('link', { name: 'Open group' })).toHaveFocus()
    })

    it('for an unverified host says to verify first, with a link to /verify, and the trip stays solo', async () => {
      serveTrips(trip('t1'))
      server.use(http.post(`${API}/trips/t1/group`, () => HttpResponse.json({ statusCode: 403, message: 'Verify your ID before starting a group' }, { status: 403 })))
      const user = userEvent.setup()
      renderApp('/trips')
      await user.click(await screen.findByRole('button', { name: 'Make it a group trip' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, make it a group' }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Verify your ID before starting a group')
      expect(within(alert).getByRole('link', { name: /verify/i })).toHaveAttribute('href', '/verify')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Make it a group trip' })).toBeInTheDocument()
    })

    it('keeps the dialog open and shows the message for any other failure', async () => {
      serveTrips(trip('t1'))
      server.use(http.post(`${API}/trips/t1/group`, () => HttpResponse.json({ statusCode: 400, message: 'This trip is no longer open' }, { status: 400 })))
      const user = userEvent.setup()
      renderApp('/trips')
      await user.click(await screen.findByRole('button', { name: 'Make it a group trip' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Yes, make it a group' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('This trip is no longer open')
    })

    it('shows a group trip with its size, its waiting requests and "Open group" instead of "Find companions"', async () => {
      serveTrips(trip('t1', { group: group({ pendingCount: 2 }) }))
      renderApp('/trips')
      const article = await screen.findByRole('article')
      expect(article).toHaveTextContent('Group · 3 of 6')
      expect(article).toHaveTextContent('2 requests')
      expect(within(article).getByRole('link', { name: 'Open group' })).toHaveAttribute('href', '/groups/t1')
      expect(within(article).queryByRole('link', { name: /find companions/i })).not.toBeInTheDocument()
      expect(within(article).queryByRole('button', { name: 'Make it a group trip' })).not.toBeInTheDocument()
      expect(within(article).getByRole('button', { name: /close trip/i })).toBeInTheDocument()
    })

    it('says "1 request" for one, and shows no badge for none', async () => {
      serveTrips(trip('t1', { group: group({ pendingCount: 1 }) }), trip('t2', { group: group() }))
      renderApp('/trips')
      const [one, none] = await screen.findAllByRole('article')
      expect(one).toHaveTextContent('1 request')
      expect(one).not.toHaveTextContent('1 requests')
      expect(none).not.toHaveTextContent(/request/i)
    })

    it('warns that closing a group trip ends the group chat', async () => {
      serveTrips(trip('t1', { group: group() }))
      const user = userEvent.setup()
      renderApp('/trips')
      await user.click(await screen.findByRole('button', { name: /close trip/i }))
      expect(screen.getByText(/ends the group chat for everyone/i)).toBeInTheDocument()
    })

    it('shows a closed group as Ended, with no "Open group"', async () => {
      serveTrips(trip('t1', { status: 'CLOSED', group: group() }))
      renderApp('/trips')
      const article = await screen.findByRole('article')
      expect(article).toHaveTextContent('Ended')
      expect(article).not.toHaveTextContent('Closed')
      expect(within(article).queryByRole('link', { name: 'Open group' })).not.toBeInTheDocument()
    })

    it('offers no "Make it a group trip" on a closed trip', async () => {
      serveTrips(trip('t1', { status: 'CLOSED' }))
      renderApp('/trips')
      await screen.findByRole('article')
      expect(screen.queryByRole('button', { name: 'Make it a group trip' })).not.toBeInTheDocument()
    })
  })
})
