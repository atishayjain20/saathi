import { act, screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { API, completeUser, groupItem, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'
import { formatDay, formatTime } from '../../dates'

/** Serve GET /requests; returns the URLs asked. */
function listMatches(items: unknown[] = []) {
  const asked: URL[] = []
  server.use(http.get(`${API}/requests`, ({ request }) => (asked.push(new URL(request.url)), HttpResponse.json(items))))
  return asked
}

describe('Chats page', () => {
  beforeEach(() => signedInAs(completeUser))

  it('is called Chats, has no tabs, and asks for the list without a box', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    expect(await screen.findByRole('heading', { name: 'Chats' })).toBeInTheDocument()
    await screen.findByRole('article', { name: 'Meera Nair' })
    expect(asked[0].searchParams.has('box')).toBe(false)
    expect(screen.queryByRole('link', { name: 'Incoming' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Outgoing' })).not.toBeInTheDocument()
  })

  it('shows the person and the trip on each card, with an Open chat link', async () => {
    listMatches([requestItem('r1', { unreadCount: 3 })])
    renderApp('/requests')
    const meera = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(within(meera).getByRole('img', { name: /meera nair/i })).toHaveAttribute('src', `${API}/photos/o1.jpg`)
    for (const text of ['Jaipur → Manali', '20–24 Jan 2027', 'Bus']) expect(meera).toHaveTextContent(text)
    expect(within(meera).getByRole('img', { name: 'Verified' })).toBeInTheDocument()
    expect(within(meera).getByRole('link', { name: /open chat/i })).toHaveAttribute('href', '/chat/r1')
    expect(within(meera).getByText('3 new')).toBeInTheDocument()
  })

  it('has no unread badge when nothing is unread, and no request buttons at all', async () => {
    listMatches([requestItem('r1')])
    renderApp('/requests')
    const meera = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(meera).not.toHaveTextContent(/new/i)
    for (const name of ['Accept', 'Decline', 'Cancel request']) expect(within(meera).queryByRole('button', { name })).not.toBeInTheDocument()
  })

  it('shows a "Rate your trip" line only on a match that can be reviewed', async () => {
    listMatches([requestItem('r1', { canReview: true }), requestItem('r2', { canReview: false }, { id: 'o2', name: 'Kabir Shah' })])
    renderApp('/requests')
    expect(within(await screen.findByRole('article', { name: 'Meera Nair' })).getByText('Rate your trip')).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Kabir Shah' })).not.toHaveTextContent('Rate your trip')
  })

  it('shows a cancelled match as Cancelled, without a chat link', async () => {
    listMatches([requestItem('r1', { status: 'CANCELLED' })])
    renderApp('/requests')
    const meera = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(meera).toHaveTextContent('Cancelled')
    expect(within(meera).queryByRole('link', { name: /open chat/i })).not.toBeInTheDocument()
  })

  it('shows "Unnamed user" for no name and "Deleted user" with no age or gender line for a deleted account', async () => {
    listMatches([
      requestItem('r1', {}, { name: null, verified: false }),
      requestItem('r2', { status: 'CANCELLED' }, { id: 'o2', name: null, age: null, gender: null, verified: false }),
    ])
    renderApp('/requests')
    const unnamed = await screen.findByRole('article', { name: 'Unnamed user' })
    expect(within(unnamed).queryByRole('img', { name: 'Verified' })).not.toBeInTheDocument()
    const gone = screen.getByRole('article', { name: 'Deleted user' })
    expect(gone).not.toHaveTextContent(/null|undefined/)
    expect(within(gone).queryByRole('img', { name: 'Verified' })).not.toBeInTheDocument()
  })

  describe('last message preview', () => {
    const message = (over: Record<string, unknown> = {}) => ({ id: 'm1', senderId: 'o1', body: 'see you at the bus stand', deleted: false, createdAt: new Date().toISOString(), ...over })

    it('shows "You: " before my own message and the plain text of theirs', async () => {
      listMatches([
        requestItem('r1', { lastMessage: message({ senderId: completeUser.id, body: 'hi' }) }),
        requestItem('r2', { lastMessage: message({ id: 'm2' }) }, { id: 'o2', name: 'Kabir Shah' }),
      ])
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(within(meera).getByText('You: hi')).toBeInTheDocument()
      const kabir = screen.getByRole('article', { name: 'Kabir Shah' })
      expect(within(kabir).getByText('see you at the bus stand')).toBeInTheDocument()
      expect(kabir).not.toHaveTextContent('You:')
    })

    it('shows "Message deleted" for a deleted message, with no text and no "You:"', async () => {
      listMatches([requestItem('r1', { lastMessage: message({ senderId: completeUser.id, body: null, deleted: true }) })])
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(within(meera).getByText('Message deleted')).toBeInTheDocument()
      expect(meera).not.toHaveTextContent(/You:|null/)
    })

    it('shows the clock time for a message from today, and the day for an older one', async () => {
      const today = new Date().toISOString()
      const older = '2027-01-05T10:00:00.000Z'
      listMatches([
        requestItem('r1', { lastMessage: message({ createdAt: today }) }),
        requestItem('r2', { lastMessage: message({ id: 'm2', createdAt: older }) }, { id: 'o2', name: 'Kabir Shah' }),
      ])
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(meera.querySelector('time')).toHaveTextContent(new RegExp(`^${formatTime(today)}$`))
      expect(meera.querySelector('time')).toHaveAttribute('datetime', today)
      expect(screen.getByRole('article', { name: 'Kabir Shah' }).querySelector('time')).toHaveTextContent(formatDay(older))
    })

    it('shows no preview when there is no last message or the match is cancelled', async () => {
      listMatches([
        requestItem('r1'),
        requestItem('r2', { status: 'CANCELLED', lastMessage: null }, { id: 'o2', name: 'Kabir Shah' }),
      ])
      renderApp('/requests')
      const meera = await screen.findByRole('article', { name: 'Meera Nair' })
      expect(meera.querySelector('time')).toBeNull()
      expect(meera).not.toHaveTextContent(/You:|Message deleted/)
      expect(screen.getByRole('article', { name: 'Kabir Shah' }).querySelector('time')).toBeNull()
    })
  })

  it('says how to get a match when there are none, with a link to find travellers', async () => {
    listMatches([])
    renderApp('/requests')
    expect(await screen.findByText(/no matches yet/i)).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: /find travellers/i })).toHaveAttribute('href', '/search')
  })

  it('shows an error with Try again when the list cannot be loaded', async () => {
    server.use(http.get(`${API}/requests`, () => HttpResponse.error()))
    renderApp('/requests')
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('reloads the list when the server says a match changed', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    await act(async () => (await connectedSocket()).emit('request-updated', { requestId: 'r1', status: 'CANCELLED' }))
    await vi.waitFor(() => expect(asked).toHaveLength(2))
  })

  it('reloads the list when a new match arrives as a notification, but not for a message notification', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    const socket = await connectedSocket()
    await act(async () => socket.emit('notification', { type: 'MESSAGE', requestId: 'r1' }))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toHaveLength(1)
    await act(async () => socket.emit('notification', { type: 'MATCH', requestId: 'r2' }))
    await vi.waitFor(() => expect(asked).toHaveLength(2))
  })

  it('reloads the list after the connection comes back (not on the first connect)', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    const socket = await connectedSocket()
    await act(async () => socket.serverConnects())
    expect(asked).toHaveLength(1)
    await act(async () => socket.connectionDrops())
    await act(async () => socket.serverConnects())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
  })

  it('reloads once, a second after the last message, when many messages arrive', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Meera Nair' })
    const socket = await connectedSocket()
    for (let i = 0; i < 3; i++) await act(async () => socket.emit('message', { requestId: 'r1', message: { id: `m${i}` } }))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(asked).toHaveLength(1) // still waiting
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: 2000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(asked).toHaveLength(2)
  })
})

describe('Chats page: groups', () => {
  beforeEach(() => signedInAs(completeUser))
  /** Serve GET /groups and GET /requests; returns the number of times each was asked. */
  function serve(groups: unknown[], matches: unknown[] = []) {
    const asked = { groups: 0, requests: 0 }
    server.use(
      http.get(`${API}/groups`, () => (asked.groups++, HttpResponse.json(groups))),
      http.get(`${API}/requests`, () => (asked.requests++, HttpResponse.json(matches))),
    )
    return asked
  }
  const message = (over: Record<string, unknown> = {}) => ({ id: 'gm1', senderId: 'h1', body: 'I booked the 9pm bus', createdAt: new Date().toISOString(), ...over })

  it('lists my groups in a Groups section above the matches, each with its size, last message and unread count', async () => {
    serve([groupItem('g1', { unreadCount: 4, lastMessage: message() })], [requestItem('r1')])
    renderApp('/requests')
    const row = await screen.findByRole('article', { name: 'Manali group' })
    expect(row).toHaveTextContent('Manali group · 3 of 6')
    expect(row).toHaveTextContent('I booked the 9pm bus')
    expect(row).toHaveTextContent('4 new')
    expect(within(row).getByRole('link', { name: /open group chat/i })).toHaveAttribute('href', '/groups/g1')
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings.indexOf('Groups')).toBeGreaterThan(-1)
    expect(headings.indexOf('Groups')).toBeLessThan(headings.indexOf('Matches'))
    expect(await screen.findByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
  })

  it('puts "You: " before my own last message', async () => {
    serve([groupItem('g1', { lastMessage: message({ senderId: completeUser.id, body: 'ok' }) })])
    renderApp('/requests')
    expect(within(await screen.findByRole('article', { name: 'Manali group' })).getByText('You: ok')).toBeInTheDocument()
  })

  it('tells the host how many join requests are waiting, with a link to the group', async () => {
    serve([groupItem('g1', { isHost: true, pendingCount: 2 })])
    renderApp('/requests')
    const row = await screen.findByRole('article', { name: 'Manali group' })
    expect(row).toHaveTextContent('2 requests')
    expect(within(row).getByRole('link', { name: /open group chat/i })).toBeInTheDocument()
  })

  it('shows a pending request as "Waiting for {host}" with Withdraw and no link', async () => {
    serve([groupItem('g1', { myStatus: 'PENDING', memberCount: 4 })])
    renderApp('/requests')
    const row = await screen.findByRole('article', { name: 'Manali group' })
    expect(row).toHaveTextContent('Waiting for Meera Nair')
    expect(within(row).queryByRole('link')).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: /withdraw/i })).toBeInTheDocument()
  })

  it('Withdraw says it is final, then leaves the group and drops the row', async () => {
    const groups = [groupItem('g1', { myStatus: 'PENDING' })]
    serve(groups)
    const left = vi.fn()
    server.use(
      http.post(`${API}/groups/g1/leave`, () => (left(), groups.length = 0, new HttpResponse(null, { status: 204 }))),
    )
    const user = userEvent.setup()
    renderApp('/requests')
    await user.click(await screen.findByRole('button', { name: /withdraw/i }))
    const dialog = await screen.findByRole('dialog', { name: /withdraw your request/i })
    expect(dialog).toHaveTextContent(/final/i)
    expect(dialog).toHaveTextContent(/cannot ask to join this group again/i)
    expect(left).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Yes, withdraw' }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Manali group' })).not.toBeInTheDocument())
    expect(left).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body).not.toHaveFocus() // focus did not fall off the page
  })

  it('keeps Withdraw and says why when it fails', async () => {
    serve([groupItem('g1', { myStatus: 'PENDING' })])
    server.use(http.post(`${API}/groups/g1/leave`, () => HttpResponse.json({ statusCode: 404, message: 'Group not found' }, { status: 404 })))
    const user = userEvent.setup()
    renderApp('/requests')
    await user.click(await screen.findByRole('button', { name: /withdraw/i }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, withdraw' }))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Group not found')
  })

  it('shows an ended group as muted "Ended", not a link', async () => {
    serve([groupItem('g1', { ended: true })])
    renderApp('/requests')
    const row = await screen.findByRole('article', { name: 'Manali group' })
    expect(row).toHaveTextContent('Ended')
    expect(within(row).queryByRole('link')).not.toBeInTheDocument()
    expect(row).not.toHaveTextContent(/new\b|requests/)
  })

  it('shows no Groups section when there are none, and the empty state when there is nothing at all', async () => {
    serve([], [])
    renderApp('/requests')
    expect(await screen.findByText(/no matches yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Groups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Matches' })).not.toBeInTheDocument()
  })

  it('with groups but no matches shows only the groups, no empty state', async () => {
    serve([groupItem('g1')], [])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Manali group' })
    expect(screen.queryByText(/no matches yet/i)).not.toBeInTheDocument()
  })

  it('shows the matches when the groups cannot be loaded, and says the groups could not be', async () => {
    server.use(
      http.get(`${API}/groups`, () => HttpResponse.json({ statusCode: 500, message: 'Something broke' }, { status: 500 })),
      http.get(`${API}/requests`, () => HttpResponse.json([requestItem('r1')])),
    )
    renderApp('/requests')
    expect(await screen.findByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your groups')
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('reloads the groups when the server says one changed', async () => {
    const asked = serve([groupItem('g1')])
    renderApp('/requests')
    await screen.findByRole('article', { name: 'Manali group' })
    const before = asked.groups
    await act(async () => (await connectedSocket()).emit('group-updated', { tripId: 'g1' }))
    await vi.waitFor(() => expect(asked.groups).toBe(before + 1))
  })
})
