import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { API, completeUser, dateInDays, myTrip, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const opened = vi.hoisted(() => vi.fn())
vi.mock('../../safety/sos', async (original) => ({ ...(await original<typeof import('../../safety/sos')>()), openUri: opened }))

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

describe('My trips: train ticket (same train from a PNR)', () => {
  const PNR = '1234567890'
  const train = (over = {}) => ({ number: '12951', name: 'Rajdhani', date: dateInDays(31), coach: 'B4', ...over })
  const checkField = () => screen.findByLabelText(/pnr/i)
  const serve = (trips: unknown[], enabled = true) =>
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json(trips)),
      http.get(`${API}/trips/train-check`, () => HttpResponse.json({ enabled })),
    )
  /** Answer PUT /trips/t1/train with a trip view that carries `train` (or a failure). Records the bodies and every request URL. */
  const servePut = (answer: () => Response | Promise<Response>) => {
    const seen = { bodies: [] as unknown[], urls: [] as string[] }
    server.events.on('request:start', ({ request }) => void seen.urls.push(request.url))
    server.use(
      http.put(`${API}/trips/t1/train`, async ({ request }) => {
        seen.bodies.push(await request.json())
        return answer()
      }),
    )
    return seen
  }
  const saved = (t: unknown) => HttpResponse.json(myTrip('t1', { mode: 'TRAIN', train: t }))
  const failed = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })

  beforeEach(() => signedInAs(completeUser))
  afterEach(() => server.events.removeAllListeners())

  it('asks for the ticket on an open TRAIN trip when the check is on: a numeric 10-digit field, a 44px button, no storage', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    renderApp('/trips')
    const field = await checkField()
    expect(field).toHaveAttribute('inputmode', 'numeric')
    expect(field).toHaveAttribute('pattern', '[0-9]{10}')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByRole('button', { name: 'Check ticket' })).toHaveClass('btn-sm') // min-h-11
    expect(screen.getByText('Add train ticket')).toBeInTheDocument()
  })

  it.each([
    ['the check is off', [myTrip('t1', { mode: 'TRAIN' })], false],
    ['the trip is not a train trip', [myTrip('t1', { mode: 'BUS' })], true],
    ['the trip is closed', [myTrip('t1', { mode: 'TRAIN', status: 'CLOSED' })], true],
  ])('shows nothing about tickets when %s', async (_name, trips, enabled) => {
    serve(trips, enabled)
    renderApp('/trips')
    await screen.findByRole('article')
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /check ticket|update|remove$/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/train ticket/i)).not.toBeInTheDocument()
  })

  it('shows nothing about tickets when the check cannot be loaded', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    server.use(http.get(`${API}/trips/train-check`, () => HttpResponse.error()))
    renderApp('/trips')
    await screen.findByRole('article')
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument()
  })

  it('checks the ticket: shows "Checking your ticket…" as a status, sends only the PNR in the body, clears the field and shows the train', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    const seen = servePut(async () => (await delay(50), saved(train())))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Checking your ticket…')
    expect(screen.getByLabelText(/pnr/i)).toHaveValue('') // cleared at once, not only after the answer
    expect(await screen.findByText(/Train 12951 Rajdhani/)).toHaveTextContent(/^Train 12951 Rajdhani · \d{1,2} [A-Z][a-z]{2} · Coach B4$/)
    expect(seen.bodies).toEqual([{ pnr: PNR }])
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check ticket' })).not.toBeInTheDocument()
  })

  it('never keeps the PNR: not in local or session storage, not in any request URL, not on the page', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    const seen = servePut(() => saved(train()))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    await screen.findByText(/Train 12951 Rajdhani/)
    const stored = (storage: Storage) => Object.keys(storage).map((key) => `${key}=${storage.getItem(key)}`).join('\n')
    expect(stored(localStorage)).not.toContain(PNR)
    expect(stored(sessionStorage)).not.toContain(PNR)
    expect(seen.urls.some((url) => url.includes(PNR))).toBe(false)
    expect(window.location.href).not.toContain(PNR)
    expect(document.body.textContent).not.toContain(PNR)
  })

  it('also clears the field when the check fails, and does not keep the PNR', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    servePut(() => failed(400, 'We could not find this PNR. Check the number.'))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not find this PNR. Check the number.')
    expect(screen.getByLabelText(/pnr/i)).toHaveValue('')
    expect(document.body.textContent).not.toContain(PNR)
  })

  it('does not call the server for a PNR that is not 10 digits, and keeps only digits', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    const seen = servePut(() => saved(train()))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), '12-34 ab 56')
    expect(screen.getByLabelText(/pnr/i)).toHaveValue('123456')
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('PNR must be 10 digits')
    expect(seen.bodies).toHaveLength(0)
  })

  it('on a waitlisted or RAC ticket says the coach comes after confirmation', async () => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    servePut(() => saved(train({ coach: null })))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByText(/Train 12951 Rajdhani/)).toHaveTextContent(/coach after confirmation$/)
    expect(screen.getByText('Add the ticket again once confirmed to show your coach')).toBeInTheDocument()
  })

  it.each([
    [400, 'This ticket is for 2 Feb, outside this trip\'s dates'],
    [400, 'This ticket is cancelled'],
    [429, 'You can check up to 5 tickets a day'],
    [503, 'Ticket check is busy. Try again later.'],
    [503, 'Ticket check is not available'],
    [404, 'Trip not found'],
  ])('shows the server message for a %i answer: %s', async (status, message) => {
    serve([myTrip('t1', { mode: 'TRAIN' })])
    servePut(() => failed(status, message))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.type(await checkField(), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.queryByRole('status')).not.toHaveTextContent(/checking/i)
    expect(screen.getByRole('button', { name: 'Check ticket' })).toBeEnabled() // can try again
  })

  it('shows a trip that already has a train as a line with Update and Remove, and no form', async () => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train() })])
    renderApp('/trips')
    expect(await screen.findByText(/Train 12951 Rajdhani/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update' })).toBeInTheDocument()
  })

  it('Update opens the form again, Cancel brings the line back, and a new PNR replaces the coach', async () => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train({ coach: null }) })])
    const seen = servePut(() => saved(train({ coach: 'S2' })))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: 'Update' }))
    expect(screen.getByLabelText(/pnr/i)).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Update' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Update' }))
    await user.type(screen.getByLabelText(/pnr/i), PNR)
    await user.click(screen.getByRole('button', { name: 'Check ticket' }))
    expect(await screen.findByText(/Coach S2/)).toBeInTheDocument()
    expect(seen.bodies).toEqual([{ pnr: PNR }])
    expect(screen.queryByText(/after confirmation/)).not.toBeInTheDocument()
  })

  it('Remove deletes the ticket from the trip and shows the form again', async () => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train() })])
    const removed = vi.fn()
    server.use(http.delete(`${API}/trips/t1/train`, () => (removed(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByLabelText(/pnr/i)).toBeInTheDocument()
    expect(removed).toHaveBeenCalledOnce()
    expect(screen.queryByText(/Train 12951/)).not.toBeInTheDocument()
  })

  it.each([
    ['closed', { status: 'CLOSED' }],
    ['past its end date', { dateFrom: '2026-01-01', dateTo: '2026-01-05T00:00:00.000Z' }],
  ])('on a trip that is %s, shows the saved train with Remove only, and Remove deletes it', async (_name, over) => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train(), ...over })])
    const removed = vi.fn()
    server.use(http.delete(`${API}/trips/t1/train`, () => (removed(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    const article = await screen.findByRole('article')
    expect(within(article).getByText(/Train 12951 Rajdhani/)).toBeInTheDocument()
    expect(within(article).queryByRole('button', { name: 'Update' })).not.toBeInTheDocument()
    expect(within(article).queryByLabelText(/pnr/i)).not.toBeInTheDocument()
    await user.click(within(article).getByRole('button', { name: 'Remove' }))
    await vi.waitFor(() => expect(screen.queryByText(/Train 12951/)).not.toBeInTheDocument())
    expect(removed).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument() // a closed trip never gets the add form
  })

  it.each([
    ['the check is off', () => {}],
    ['the check cannot be loaded', () => server.use(http.get(`${API}/trips/train-check`, () => HttpResponse.error()))],
  ])('still shows a saved train with Remove only, and Remove works, when %s', async (_name, breakCheck) => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train() })], false)
    breakCheck()
    const removed = vi.fn()
    server.use(http.delete(`${API}/trips/t1/train`, () => (removed(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    expect(await screen.findByText(/Train 12951 Rajdhani/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Update' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await vi.waitFor(() => expect(screen.queryByText(/Train 12951/)).not.toBeInTheDocument())
    expect(removed).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText(/pnr/i)).not.toBeInTheDocument() // the check is off: no add form
  })

  it('keeps the line and shows the error when Remove fails', async () => {
    serve([myTrip('t1', { mode: 'TRAIN', train: train() })])
    server.use(http.delete(`${API}/trips/t1/train`, () => failed(400, 'Something went wrong on our side')))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side')
    expect(screen.getByText(/Train 12951 Rajdhani/)).toBeInTheDocument()
  })
})

describe('My trips: shared links', () => {
  const serveTrips = (...trips: unknown[]) => server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json(trips)))
  beforeEach(() => {
    opened.mockClear()
    signedInAs(completeUser)
  })

  it('offers Share on WhatsApp on an open account trip only', async () => {
    serveTrips(trip('t1'), trip('t2', { status: 'CLOSED' }), trip('t3', { dateFrom: '2026-01-01', dateTo: '2026-01-05' }))
    renderApp('/trips')
    const articles = await screen.findAllByRole('article')
    expect(within(articles[0]).getByRole('button', { name: /share on whatsapp/i })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /share on whatsapp/i })).toHaveLength(1)
  })

  it('offers no Share on a trip saved only on this phone', async () => {
    localStorage.clear()
    renderApp('/trips')
    expect(screen.queryByRole('button', { name: /share on whatsapp/i })).not.toBeInTheDocument()
  })

  it('Share on WhatsApp asks for the link, opens WhatsApp, and then offers Stop shared links', async () => {
    serveTrips(trip('t1'))
    server.use(http.post(`${API}/trips/t1/share`, () => HttpResponse.json({ token: 'AbCdEfGhIjKlMnOpQrStUv' })))
    const user = userEvent.setup()
    renderApp('/trips')
    expect(screen.queryByRole('button', { name: /stop shared links/i })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /share on whatsapp/i }))
    await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce())
    expect(opened.mock.calls[0][0]).toMatch(/^https:\/\/wa\.me\/\?text=Mere%20saath%20chalega%20koi%3F%20Manali/)
    expect(await screen.findByRole('button', { name: /stop shared links/i })).toBeInTheDocument()
  })

  it('shows the server message and opens nothing when sharing fails', async () => {
    serveTrips(trip('t1'))
    server.use(http.post(`${API}/trips/t1/share`, () => HttpResponse.json({ statusCode: 400, message: 'This trip is no longer open' }, { status: 400 })))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: /share on whatsapp/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This trip is no longer open')
    expect(opened).not.toHaveBeenCalled()
  })

  it('Stop shared links shows only while sharing, calls DELETE, then goes away', async () => {
    serveTrips(trip('t1', { sharing: true }), trip('t2', { sharing: false }))
    const stopped = vi.fn()
    server.use(http.delete(`${API}/trips/t1/share`, () => (stopped(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/trips')
    const stop = await screen.findByRole('button', { name: /stop shared links/i })
    expect(screen.getAllByRole('button', { name: /stop shared links/i })).toHaveLength(1)
    await user.click(stop)
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /stop shared links/i })).not.toBeInTheDocument())
    expect(stopped).toHaveBeenCalledOnce()
  })

  it('keeps Stop shared links and shows the error when DELETE fails', async () => {
    serveTrips(trip('t1', { sharing: true }))
    server.use(http.delete(`${API}/trips/t1/share`, () => HttpResponse.json({ statusCode: 500, message: 'Something went wrong on our side' }, { status: 500 })))
    const user = userEvent.setup()
    renderApp('/trips')
    await user.click(await screen.findByRole('button', { name: /stop shared links/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side')
    expect(screen.getByRole('button', { name: /stop shared links/i })).toBeInTheDocument()
  })
})
