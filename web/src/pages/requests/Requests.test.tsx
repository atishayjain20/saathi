import { act, screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

/** Serve GET /requests; returns the URLs asked. */
function listMatches(items: unknown[] = []) {
  const asked: URL[] = []
  server.use(http.get(`${API}/requests`, ({ request }) => (asked.push(new URL(request.url)), HttpResponse.json(items))))
  return asked
}

describe('Matches page', () => {
  beforeEach(() => signedInAs(completeUser))

  it('is called Matches, has no tabs, and asks for the list without a box', async () => {
    const asked = listMatches([requestItem('r1')])
    renderApp('/requests')
    expect(await screen.findByRole('heading', { name: 'Matches' })).toBeInTheDocument()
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
    for (const text of ['29, Female', 'Verified', 'Jaipur → Manali', '20 Jan 2027 to 24 Jan 2027', 'Bus']) expect(meera).toHaveTextContent(text)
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
    expect(unnamed).not.toHaveTextContent('Verified')
    const gone = screen.getByRole('article', { name: 'Deleted user' })
    expect(gone).not.toHaveTextContent(/null|undefined|Verified/)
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
