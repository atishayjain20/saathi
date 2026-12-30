import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, signedInAs } from '../test/utils'
import { connectedSocket } from '../test/fakeSocket'
import { server } from '../test/setup'

const note = (id: string, type: string, name: string | null, over = {}) => ({
  id,
  type,
  requestId: `req-${id}`,
  read: false,
  createdAt: '2027-01-06T09:30:00.000Z',
  otherUser: { id: `u-${id}`, name },
  ...over,
})
const serve = (items: unknown[], unreadCount = items.filter((i) => !(i as { read: boolean }).read).length) =>
  server.use(http.get(`${API}/notifications`, () => HttpResponse.json({ items, unreadCount })))

describe('Notifications bell in the header', () => {
  beforeEach(() => signedInAs(completeUser))

  it('shows the unread count in its name, and no count when everything is read', async () => {
    serve([note('1', 'MESSAGE', 'Asha')], 3)
    renderApp('/home')
    expect(await screen.findByRole('link', { name: 'Notifications, 3 unread' })).toHaveAttribute('href', '/notifications')
  })

  it('has a plain name when nothing is unread', async () => {
    serve([])
    renderApp('/home')
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('updates when a notification arrives on the socket', async () => {
    let unread = 0
    server.use(http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: unread })))
    renderApp('/home')
    await screen.findByRole('link', { name: 'Notifications' })
    unread = 1
    await act(async () => (await connectedSocket()).emit('notification', { type: 'MESSAGE', requestId: 'r1' }))
    expect(await screen.findByRole('link', { name: 'Notifications, 1 unread' })).toBeInTheDocument()
  })

  it('puts Chats in the main navigation, and Settings on the Profile hub', async () => {
    renderApp('/me')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Chats' })).toHaveAttribute('href', '/requests')
    expect(within(nav).queryByRole('link', { name: 'Requests' })).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  })

  it('has no bell for a visitor who is not logged in', async () => {
    localStorage.removeItem('saathi.refreshToken')
    renderApp('/search')
    await screen.findByRole('heading', { name: /log in/i })
    expect(screen.queryByRole('link', { name: /^Notifications/ })).not.toBeInTheDocument()
  })
})

describe('Notifications page', () => {
  beforeEach(() => signedInAs(completeUser))

  it('lists each notification (match or message) with a link to the right place and marks unread ones with text', async () => {
    serve([
      note('1', 'MATCH', 'Priya'),
      note('2', 'MATCH', null, { read: true }),
      note('3', 'MESSAGE', null),
    ])
    renderApp('/notifications')
    const match = await screen.findByRole('link', { name: /it's a match with priya/i })
    expect(match).toHaveAttribute('href', '/chat/req-1')
    expect(within(match).getByText('unread')).toBeInTheDocument()
    const read = screen.getByRole('link', { name: /it's a match with unnamed user/i })
    expect(read).toHaveAttribute('href', '/chat/req-2')
    expect(within(read).queryByText('unread')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /new message from unnamed user/i })).toHaveAttribute('href', '/chat/req-3')
  })

  it('skips a notification type it does not know yet, so a future type never blanks the page', async () => {
    serve([note('1', 'SOMETHING_NEW' as 'MATCH', 'Asha'), note('2', 'MATCH', 'Priya')])
    renderApp('/notifications')
    expect(await screen.findByRole('link', { name: /it's a match with priya/i })).toBeInTheDocument()
    expect(screen.getByRole('main').querySelectorAll('li')).toHaveLength(1)
  })

  it('shows a new traveller on my route, linking to my trip in the search deck, with the same unread style', async () => {
    serve([
      note('1', 'NEW_TRAVELLER', 'Asha', { requestId: null, tripId: 'trip-9', trip: { destCity: 'Manali', dateFrom: '2027-01-12', dateTo: '2027-01-15' } }),
      note('2', 'NEW_TRAVELLER', 'Ravi', { read: true, requestId: null, tripId: 'trip-8', trip: { destCity: 'Goa', dateFrom: '2027-01-28', dateTo: '2027-02-02' } }),
      note('3', 'MATCH', 'Priya', { tripId: null, trip: null }),
    ])
    renderApp('/notifications')
    const fresh = await screen.findByRole('link', { name: /asha is going to manali · 12–15 jan 2027/i })
    expect(fresh).toHaveAttribute('href', '/search?trip=trip-9')
    expect(within(fresh).getByText('unread')).toBeInTheDocument()
    expect(within(fresh).getByText(/asha is going to manali/i)).toHaveClass('font-bold')
    const read = screen.getByRole('link', { name: /ravi is going to goa · 28 jan 2027 – 2 feb 2027/i })
    expect(read).toHaveAttribute('href', '/search?trip=trip-8')
    expect(within(read).queryByText('unread')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /it's a match with priya/i })).toHaveAttribute('href', '/chat/req-3')
  })

  it('reloads the list when a new-traveller notification arrives on the socket, which has no request id', async () => {
    let items: unknown[] = []
    server.use(http.get(`${API}/notifications`, () => HttpResponse.json({ items, unreadCount: items.length })))
    renderApp('/notifications')
    await screen.findByText('No notifications yet.')
    items = [note('1', 'NEW_TRAVELLER', 'Asha', { requestId: null, tripId: 'trip-9', trip: { destCity: 'Manali', dateFrom: '2027-01-12', dateTo: '2027-01-15' } })]
    await act(async () => (await connectedSocket()).emit('notification', { type: 'NEW_TRAVELLER' }))
    expect(await screen.findByRole('link', { name: /asha is going to manali/i })).toBeInTheDocument()
  })

  it('"Mark all read" posts read-all and clears the unread marks and the bell count', async () => {
    let read = false
    server.use(
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [note('1', 'MESSAGE', 'Asha', { read })], unreadCount: read ? 0 : 1 })),
      http.post(`${API}/notifications/read-all`, () => ((read = true), new HttpResponse(null, { status: 204 }))),
    )
    const user = userEvent.setup()
    renderApp('/notifications')
    expect(await screen.findByRole('link', { name: 'Notifications, 1 unread' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark all read' }))
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument()
    expect(within(within(screen.getByRole('main')).getByRole('link', { name: /new message from asha/i })).queryByText('unread')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument()
  })

  it('says so when there are no notifications', async () => {
    serve([])
    renderApp('/notifications')
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument()
  })

  it('shows an error when "Mark all read" fails', async () => {
    serve([note('1', 'MESSAGE', 'Asha')])
    server.use(http.post(`${API}/notifications/read-all`, () => HttpResponse.json({ statusCode: 500, message: 'Try later' }, { status: 500 })))
    const user = userEvent.setup()
    renderApp('/notifications')
    await user.click(await screen.findByRole('button', { name: 'Mark all read' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Try later')
  })
})
