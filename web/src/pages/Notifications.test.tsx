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

  it('puts Requests and Settings in the main navigation', async () => {
    renderApp('/home')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Requests' })).toHaveAttribute('href', '/requests')
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  })

  it('has no bell for a visitor who is not logged in', async () => {
    localStorage.removeItem('saathi.refreshToken')
    renderApp('/home')
    await screen.findByRole('heading', { name: /log in/i })
    expect(screen.queryByRole('link', { name: /^Notifications/ })).not.toBeInTheDocument()
  })
})

describe('Notifications page', () => {
  beforeEach(() => signedInAs(completeUser))

  it('lists each notification with a link to the right place and marks unread ones with text', async () => {
    serve([
      note('1', 'REQUEST_RECEIVED', 'Priya'),
      note('2', 'REQUEST_ACCEPTED', 'Kabir', { read: true }),
      note('3', 'MESSAGE', null),
    ])
    renderApp('/notifications')
    const received = await screen.findByRole('link', { name: /priya sent you a request/i })
    expect(received).toHaveAttribute('href', '/requests?box=incoming')
    expect(within(received).getByText('New')).toBeInTheDocument()
    const accepted = screen.getByRole('link', { name: /kabir accepted your request/i })
    expect(accepted).toHaveAttribute('href', '/chat/req-2')
    expect(within(accepted).queryByText('New')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /new message from unnamed user/i })).toHaveAttribute('href', '/chat/req-3')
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
    expect(within(within(screen.getByRole('main')).getByRole('link', { name: /new message from asha/i })).queryByText('New')).not.toBeInTheDocument()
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
