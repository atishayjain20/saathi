import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

/** Serve GET /requests by box; returns the list of boxes asked for. */
function listRequests(incoming: unknown[] = [], outgoing: unknown[] = []) {
  const asked: string[] = []
  server.use(
    http.get(`${API}/requests`, ({ request }) => {
      const box = new URL(request.url).searchParams.get('box')!
      asked.push(box)
      return HttpResponse.json(box === 'incoming' ? incoming : outgoing)
    }),
  )
  return asked
}
const card = (name: string) => within(screen.getByRole('article', { name }))

describe('Requests page', () => {
  beforeEach(() => signedInAs(completeUser))

  it('opens on Incoming, keeps the tab in the URL, and fetches the other box when Outgoing is chosen', async () => {
    const asked = listRequests([requestItem('r1')], [requestItem('r2', {}, { name: 'Kabir Shah' })])
    const user = userEvent.setup()
    renderApp('/requests')
    expect(await screen.findByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Incoming' })).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('link', { name: 'Outgoing' }))
    expect(await screen.findByRole('article', { name: 'Kabir Shah' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Outgoing' })).toHaveAttribute('aria-current', 'page')
    expect(asked).toEqual(['incoming', 'outgoing'])
  })

  it('opens the tab named in the URL', async () => {
    const asked = listRequests([], [requestItem('r2')])
    renderApp('/requests?box=outgoing')
    expect(await screen.findByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
    expect(asked).toEqual(['outgoing'])
  })

  it('shows the person, the trip, the message and the status on each card', async () => {
    listRequests([requestItem('r1')])
    renderApp('/requests')
    const meera = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(within(meera).getByRole('img', { name: /meera nair/i })).toHaveAttribute('src', `${API}/photos/o1.jpg`)
    for (const text of ['29, Female', 'Verified', 'Jaipur → Manali', '20 Jan 2027 to 24 Jan 2027', 'Bus', 'Can I join your trip?', 'Pending']) {
      expect(meera).toHaveTextContent(text)
    }
  })

  it('shows "Unnamed user" and leaves out the Verified badge when the person is not verified', async () => {
    listRequests([requestItem('r1', {}, { name: null, verified: false })])
    renderApp('/requests')
    expect(await screen.findByRole('article', { name: 'Unnamed user' })).not.toHaveTextContent('Verified')
  })

  it.each([
    ['incoming', 'No incoming requests yet.'],
    ['outgoing', 'You have not sent any requests yet.'],
  ])('says so when the %s box is empty', async (box, text) => {
    listRequests()
    renderApp(`/requests?box=${box}`)
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('shows an error with Try again when the list cannot be loaded', async () => {
    server.use(http.get(`${API}/requests`, () => HttpResponse.error()))
    renderApp('/requests')
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  describe('incoming pending request', () => {
    it('Accept posts to /accept and the card turns into Accepted with an Open chat link', async () => {
      listRequests([requestItem('r1')])
      const accepted = vi.fn()
      server.use(http.post(`${API}/requests/r1/accept`, () => (accepted(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(within(meera).queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
      await user.click(within(meera).getByRole('button', { name: 'Accept' }))
      expect(await within(meera).findByRole('link', { name: /open chat/i })).toHaveAttribute('href', '/chat/r1')
      expect(meera).toHaveTextContent('Accepted')
      expect(within(meera).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
      expect(accepted).toHaveBeenCalledTimes(1)
    })

    it('Decline posts to /decline and the card shows Declined with no buttons', async () => {
      listRequests([requestItem('r1')])
      server.use(http.post(`${API}/requests/r1/decline`, () => new HttpResponse(null, { status: 204 })))
      const user = userEvent.setup()
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      await user.click(within(meera).getByRole('button', { name: 'Decline' }))
      await vi.waitFor(() => expect(meera).toHaveTextContent('Declined'))
      expect(within(meera).queryByRole('button')).not.toBeInTheDocument()
    })

    it('shows the server message when accepting is refused (unverified)', async () => {
      listRequests([requestItem('r1')])
      server.use(http.post(`${API}/requests/r1/accept`, () => HttpResponse.json({ statusCode: 403, message: 'Verify your ID before accepting' }, { status: 403 })))
      const user = userEvent.setup()
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      await user.click(within(meera).getByRole('button', { name: 'Accept' }))
      expect(await within(meera).findByRole('alert')).toHaveTextContent('Verify your ID before accepting')
      expect(within(meera).getByRole('button', { name: 'Accept' })).toBeEnabled()
    })

    it('on 409 shows the message and loads the list again so the card shows the real state', async () => {
      listRequests([requestItem('r1')])
      server.use(http.post(`${API}/requests/r1/accept`, () => HttpResponse.json({ statusCode: 409, message: 'This request has changed' }, { status: 409 })))
      const user = userEvent.setup()
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      server.use(http.get(`${API}/requests`, () => HttpResponse.json([requestItem('r1', { status: 'CANCELLED' })])))
      await user.click(within(meera).getByRole('button', { name: 'Accept' }))
      await vi.waitFor(() => expect(card('Meera Nair').getByText('Cancelled')).toBeInTheDocument())
      expect(screen.getByRole('alert')).toHaveTextContent('This request has changed')
    })
  })

  describe('outgoing pending request', () => {
    it('asks for confirmation before cancelling, then shows Cancelled', async () => {
      listRequests([], [requestItem('r2')])
      const cancelled = vi.fn()
      server.use(http.post(`${API}/requests/r2/cancel`, () => (cancelled(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/requests?box=outgoing')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(within(meera).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
      await user.click(within(meera).getByRole('button', { name: 'Cancel request' }))
      const dialog = await screen.findByRole('dialog', { name: /cancel this request/i })
      expect(cancelled).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, cancel request' }))
      await vi.waitFor(() => expect(meera).toHaveTextContent('Cancelled'))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(cancelled).toHaveBeenCalledTimes(1)
    })

    it('keeps the request when the person chooses "No, keep it"', async () => {
      listRequests([], [requestItem('r2')])
      const user = userEvent.setup()
      renderApp('/requests?box=outgoing')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      await user.click(within(meera).getByRole('button', { name: 'Cancel request' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'No, keep it' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(meera).toHaveTextContent('Pending')
    })

    it('shows the server message inside the dialog when cancelling fails', async () => {
      listRequests([], [requestItem('r2')])
      server.use(http.post(`${API}/requests/r2/cancel`, () => HttpResponse.json({ statusCode: 409, message: 'This request has changed' }, { status: 409 })))
      const user = userEvent.setup()
      renderApp('/requests?box=outgoing')
      await user.click(within(await screen.findByRole('article', { name: 'Meera Nair' })).getByRole('button', { name: 'Cancel request' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Yes, cancel request' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('This request has changed')
    })
  })

  it('accepted request: Open chat link with an unread badge only when there are unread messages', async () => {
    listRequests([requestItem('r1', { status: 'ACCEPTED', unreadCount: 3 }), requestItem('r2', { status: 'ACCEPTED' }, { id: 'o2', name: 'Kabir Shah' })])
    renderApp('/requests')
    const meera = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(within(meera).getByRole('link', { name: /open chat/i })).toHaveAttribute('href', '/chat/r1')
    expect(within(meera).getByText('3 new')).toBeInTheDocument()
    expect(card('Kabir Shah').queryByText(/new/)).not.toBeInTheDocument()
  })

  it('reloads the list when the server says a request changed', async () => {
    const asked = listRequests([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    await act(async () => (await connectedSocket()).emit('request-updated', { requestId: 'r1', status: 'CANCELLED' }))
    await vi.waitFor(() => expect(asked).toEqual(['incoming', 'incoming']))
  })

  it('shows "Deleted user" for an account that was deleted, with no age or gender line', async () => {
    listRequests([requestItem('r1', { status: 'CANCELLED' }, { name: null, age: null, gender: null, verified: false })])
    renderApp('/requests')
    const gone = await screen.findByRole('article', { name: 'Deleted user' })
    expect(gone).not.toHaveTextContent(/null|undefined|Verified/)
    expect(within(gone).queryByText(/,\s*$|^, /)).not.toBeInTheDocument()
  })

  it('reloads the list after the connection comes back (not on the first connect)', async () => {
    const asked = listRequests([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    const socket = await connectedSocket()
    await act(async () => socket.serverConnects())
    expect(asked).toEqual(['incoming'])
    await act(async () => socket.connectionDrops())
    await act(async () => socket.serverConnects())
    await vi.waitFor(() => expect(asked).toEqual(['incoming', 'incoming']))
  })

  it('reloads once, a second after the last message, when many messages arrive', async () => {
    const asked = listRequests([requestItem('r1', { status: 'ACCEPTED' })])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    const socket = await connectedSocket()
    for (let i = 0; i < 3; i++) await act(async () => socket.emit('message', { requestId: 'r1', message: { id: `m${i}` } }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(asked).toEqual(['incoming']) // still waiting
    await vi.waitFor(() => expect(asked).toEqual(['incoming', 'incoming']), { timeout: 2000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(asked).toHaveLength(2)
  })
})
