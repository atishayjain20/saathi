import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { server } from './test/setup'
import { connectedSocket } from './test/fakeSocket'
import { ENDPOINT, servePush, stubPushBrowser } from './test/push'
import { emit, PushNotifications, stubNativePush, TOKEN } from './test/fakePushPlugin'
import { adminUser, API, completeUser, groupDetail, groupItem, myTrip, newUser, renderApp, requestItem, signedInAs } from './test/utils'

vi.mock('@capacitor/push-notifications', async () => await import('./test/fakePushPlugin'))

describe('route guards', () => {
  it('sends a visitor who is not logged in to /login', async () => {
    renderApp('/search')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
  })

  it.each(['/home', '/verify'])('sends a user with an incomplete profile from %s to /profile', async (path) => {
    signedInAs(newUser)
    renderApp(path)
    expect(await screen.findByRole('heading', { name: /set up your profile/i })).toBeInTheDocument()
  })

  it('lets a user with a complete profile reach /home', async () => {
    signedInAs(completeUser)
    renderApp('/home')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('shows the tick next to the name and no status card once the ID is approved', async () => {
    signedInAs({ ...completeUser, verificationStatus: 'APPROVED' })
    renderApp('/home')
    const heading = await screen.findByRole('heading', { name: /hi, asha/i })
    expect(within(heading).getByRole('img', { name: 'Verified' })).toBeInTheDocument()
    expect(screen.queryByText('You are verified.')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the status card and no tick while the ID is not approved', async () => {
    signedInAs({ ...completeUser, verificationStatus: 'NONE' })
    renderApp('/home')
    expect(await screen.findByText(/you are not verified yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Verified' })).not.toBeInTheDocument()
  })

  it('moves a logged-in user away from /login', async () => {
    signedInAs(completeUser)
    renderApp('/login')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('opens Home, not the landing page, for a signed-in user (the app always starts at /)', async () => {
    signedInAs(completeUser)
    renderApp('/')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('shows the landing page to a guest', async () => {
    renderApp('/')
    expect((await screen.findAllByRole('link', { name: /plan a trip/i }))[0]).toHaveAttribute('href', '/trips/new')
    expect(screen.getAllByRole('link', { name: /^log in$/i })[0]).toHaveAttribute('href', '/login')
  })
})

describe('reloading with a stored session', () => {
  /** /me needs a token, so a reload (no access token in memory) has to go through refresh. */
  function meNeedsRefresh(refresh: () => Response) {
    localStorage.setItem('saathi.refreshToken', 'stored')
    server.use(
      http.get(`${API}/me`, ({ request }) =>
        request.headers.get('authorization') ? HttpResponse.json(completeUser) : HttpResponse.json({ message: 'x' }, { status: 401 }),
      ),
      http.post(`${API}/auth/refresh`, refresh),
    )
  }

  it.each([
    ['refresh has a network error', () => HttpResponse.error()],
    ['refresh answers 503', () => new HttpResponse(null, { status: 503 })],
  ])('keeps the stored session and offers a retry when %s', async (_name, refresh) => {
    meNeedsRefresh(refresh)
    renderApp('/home')
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /log in/i })).not.toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBe('stored')

    server.use(http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r' })))
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('keeps the stored session when /me itself cannot be reached', async () => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/me`, () => HttpResponse.error()))
    renderApp('/home')
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBe('old-refresh')
  })

  it('goes to /login when the server rejects the refresh token', async () => {
    meNeedsRefresh(() => HttpResponse.json({ message: 'x' }, { status: 401 }))
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
  })
})

describe('log out', () => {
  it('signs out at once, even if the server never answers, and still tells the server', async () => {
    signedInAs(completeUser)
    let logoutBody: unknown
    server.use(
      http.post(`${API}/auth/logout`, async ({ request }) => {
        logoutBody = await request.json()
        await delay('infinite')
      }),
    )
    renderApp('/me')
    await userEvent.click(await screen.findByRole('button', { name: /log out/i }))
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
    await vi.waitFor(() => expect(logoutBody).toEqual({ refreshToken: 'old-refresh' }))
  })

  it('sends the saved push endpoint so the server stops notifying this device, and unsubscribes the browser', async () => {
    signedInAs(completeUser)
    const { subscription } = stubPushBrowser({ permission: 'granted', existing: true })
    localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
    let logoutBody: unknown
    server.use(http.post(`${API}/auth/logout`, async ({ request }) => ((logoutBody = await request.json()), new HttpResponse(null, { status: 204 }))))
    renderApp('/me')
    await userEvent.click(await screen.findByRole('button', { name: /log out/i }))
    await vi.waitFor(() => expect(logoutBody).toEqual({ refreshToken: 'old-refresh', pushEndpoint: ENDPOINT }))
    await vi.waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalled())
    expect(localStorage.getItem('saathi.pushEndpoint')).toBeNull()
  })
})

describe('push sync', () => {
  it('registers this device again when a signed-in person opens the app with push on', async () => {
    signedInAs(completeUser)
    stubPushBrowser({ permission: 'granted', existing: true })
    const calls = servePush()
    localStorage.setItem('saathi.pushEndpoint', 'https://fcm.googleapis.com/fcm/send/old')
    renderApp('/home')
    await vi.waitFor(() => expect(calls.registered).toEqual([{ kind: 'WEB', endpoint: ENDPOINT, p256dh: 'P256', auth: 'AUTH' }]))
  })

  it('in the Android app, registers the current token again and opens the page of a tapped notification', async () => {
    signedInAs(completeUser)
    stubNativePush({ permission: 'granted' })
    const calls = servePush({ webPushKey: null, fcm: true })
    localStorage.setItem('saathi.pushEndpoint', 'old-token')
    renderApp('/home')
    await vi.waitFor(() => expect(calls.registered).toEqual([{ kind: 'FCM', endpoint: TOKEN }]))
    server.use(http.get(`${API}/blocks`, () => HttpResponse.json([])))
    await vi.waitFor(() => expect(vi.mocked(PushNotifications.addListener).mock.calls.some(([name]) => name === 'pushNotificationActionPerformed')).toBe(true))
    act(() => emit('pushNotificationActionPerformed', { notification: { data: { url: 'settings' } } }))
    expect(await screen.findByRole('heading', { name: 'Blocked people' })).toBeInTheDocument()
  })
})

describe('Chats tab badge', () => {
  const serveUnread = (unreadCount: number) => server.use(http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount })))

  it('names the tab with the unread count, and a plain "Chats" when there is none', async () => {
    signedInAs(completeUser)
    serveUnread(3)
    renderApp('/home')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Chats, 3 unread' })).toHaveAttribute('href', '/requests')
  })

  it('has no badge at 0, and updates when a notification arrives on the socket', async () => {
    signedInAs(completeUser)
    renderApp('/home')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Chats' })).toBeInTheDocument()
    serveUnread(2)
    await act(async () => (await connectedSocket()).emit('notification', { type: 'MESSAGE', requestId: 'r1' }))
    expect(await within(nav).findByRole('link', { name: 'Chats, 2 unread' })).toBeInTheDocument()
  })
})

describe('Chats tab badge with groups', () => {
  const serve = (unreadCount: number, groups: unknown[]) =>
    server.use(
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount })),
      http.get(`${API}/groups`, () => HttpResponse.json(groups)),
    )

  it('adds group unread and, for groups I host, waiting join requests to the 1:1 unread count', async () => {
    signedInAs(completeUser)
    serve(2, [
      groupItem('g1', { unreadCount: 3 }),
      groupItem('g2', { isHost: true, unreadCount: 1, pendingCount: 4 }),
      groupItem('g3', { myStatus: 'PENDING' }),
      groupItem('g4', { ended: true }),
    ])
    renderApp('/home')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Chats, 10 unread' })).toBeInTheDocument()
  })

  it('counts a group alone, and drops to a plain "Chats" at 0', async () => {
    signedInAs(completeUser)
    serve(0, [groupItem('g1', { unreadCount: 5 })])
    renderApp('/home')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Chats, 5 unread' })).toBeInTheDocument()
    serve(0, [groupItem('g1', { unreadCount: 0 })])
    await act(async () => (await connectedSocket()).emit('group-updated', { tripId: 'g1' }))
    expect(await within(nav).findByRole('link', { name: 'Chats' })).toBeInTheDocument()
  })

  it('keeps the Chats tab marked as current on a group page', async () => {
    signedInAs(completeUser)
    server.use(
      http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
      http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/groups/g1')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    await screen.findByRole('heading', { name: 'Manali group' })
    expect(within(nav).getByRole('link', { name: 'Chats' })).toHaveAttribute('aria-current', 'true')
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('sends a logged-out visitor from a group page to /login', async () => {
    renderApp('/groups/g1')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
  })

  it('opens the group page from a push notification that names it', async () => {
    signedInAs(completeUser)
    stubNativePush()
    server.use(
      http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
      http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/home')
    await screen.findByText(/hi, asha/i)
    await vi.waitFor(() => expect(vi.mocked(PushNotifications.addListener).mock.calls.some(([name]) => name === 'pushNotificationActionPerformed')).toBe(true))
    act(() => emit('pushNotificationActionPerformed', { notification: { data: { url: 'groups/g1' } } }))
    expect(await screen.findByRole('heading', { name: 'Manali group' })).toBeInTheDocument()
  })
})

describe('admin area and navigation', () => {
  it('shows the Admin link only to admins', async () => {
    signedInAs(adminUser)
    renderApp('/me')
    expect(await screen.findByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin/verifications')
  })

  it('has a Main nav with Home, Trips, Find, Chats and Profile tabs, and marks the current one', async () => {
    signedInAs(completeUser)
    renderApp('/requests')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    for (const [name, href] of [['Home', '/home'], ['Trips', '/trips'], ['Find', '/search'], ['Chats', '/requests'], ['Profile', '/me']]) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(within(nav).getByRole('link', { name: 'Chats' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('keeps the Chats tab marked as current inside a chat', async () => {
    signedInAs(completeUser)
    server.use(
      http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
      http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/chat/r1')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    await screen.findByRole('heading', { name: /meera nair/i })
    expect(within(nav).getByRole('link', { name: 'Chats' })).toHaveAttribute('aria-current', 'true')
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('leaves Trips, Find and Chats out of the Main nav until the profile is complete', async () => {
    signedInAs(newUser)
    renderApp('/profile')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Profile' })).toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Trips' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Find' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Chats' })).not.toBeInTheDocument()
  })

  it('does not show the Admin link to normal users, and sends them away from /admin pages', async () => {
    signedInAs(completeUser)
    renderApp('/admin/reports')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument()
  })

  it('sends a logged-out visitor from /admin/audit-log to /login', async () => {
    renderApp('/admin/audit-log')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
  })
})

describe('suspended account', () => {
  it('logs out with a clear message when the refresh answers 403 ACCOUNT_SUSPENDED', async () => {
    localStorage.setItem('saathi.refreshToken', 'stored')
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' }, { status: 403 })),
    )
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Your account has been suspended')
  })
})

describe('home', () => {
  it('links to posting a trip, finding travellers and my trips', async () => {
    signedInAs(completeUser)
    renderApp('/home')
    expect(await screen.findByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
    expect(screen.getByRole('link', { name: /find travellers/i })).toHaveAttribute('href', '/search')
    expect(screen.getByRole('link', { name: /my trips/i })).toHaveAttribute('href', '/trips')
  })
})

describe('browse without a trip', () => {
  const lookup = () => http.get(`${API}/cities`, () => HttpResponse.json([{ id: 2, name: 'Manali', state: 'Himachal Pradesh' }]))

  it('Home shows Browse (not "Plan your first trip") for a member with no open trip', async () => {
    signedInAs(completeUser)
    server.use(lookup())
    renderApp('/home')
    expect(await screen.findByLabelText('Going to')).toBeInTheDocument()
    expect(screen.queryByText('Plan your first trip')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
  })

  it('Home still shows the next trip, and no Browse, for a member with an open trip', async () => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1')])))
    renderApp('/home')
    expect(await screen.findByRole('link', { name: 'Find companions' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Going to')).not.toBeInTheDocument()
  })

  it('a guest can open /browse and sees the limited cards', async () => {
    server.use(
      lookup(),
      http.get(`${API}/trips/browse/public`, () =>
        HttpResponse.json({ items: [{ destCity: { name: 'Manali', state: 'Himachal Pradesh' }, dateFrom: '2027-01-20', dateTo: '2027-01-24', dateFlex: 'FIXED', mode: 'BUS', owner: { firstName: 'Priya', age: 28 } }], hasMore: false }),
      ),
    )
    renderApp('/browse?to=Manali')
    expect(await screen.findByRole('heading', { name: /browse trips/i })).toBeInTheDocument()
    expect(await screen.findByText('Priya, 28')).toBeInTheDocument()
  })

  it('the landing page has a "See who\'s going" link to /browse', async () => {
    renderApp('/')
    expect(await screen.findByRole('link', { name: "See who's going" })).toHaveAttribute('href', '/browse')
  })
})
