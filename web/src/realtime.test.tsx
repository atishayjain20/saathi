import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from './auth'
import { RealtimeProvider, useSocketEvent } from './realtime'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { act } from 'react'
import { API, completeUser, renderApp, signedInAs } from './test/utils'
import { connectedSocket, latestSocket, sockets } from './test/fakeSocket'
import { server } from './test/setup'

describe('chat socket', () => {
  it('connects once to /chat with the current access token for a logged-in user, and keeps one socket while navigating', async () => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([])))
    const user = userEvent.setup()
    renderApp('/home')
    await screen.findByText(/hi, asha/i)
    await connectedSocket()
    expect(sockets).toHaveLength(1)
    expect(latestSocket().url).toBe(`${API}/chat`)
    await user.click(screen.getByRole('link', { name: 'My trips' }))
    await screen.findByRole('heading', { name: 'My trips' })
    expect(sockets).toHaveLength(1)
    expect(latestSocket().disconnected).toBe(false)
  })

  it('does not connect for a visitor who is not logged in', async () => {
    renderApp('/')
    await screen.findAllByRole('link', { name: /plan a trip/i })
    expect(sockets).toHaveLength(0)
  })

  it('disconnects on logout', async () => {
    signedInAs(completeUser)
    server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })))
    const user = userEvent.setup()
    renderApp('/me')
    await screen.findByRole('heading', { name: /asha rao/i })
    const socket = await connectedSocket()
    await user.click(screen.getByRole('button', { name: 'Log out' }))
    await screen.findByRole('heading', { name: /log in/i })
    expect(socket.disconnected).toBe(true)
  })

  it('sends the access token in the handshake', async () => {
    signedInAs(completeUser)
    // After a reload there is no access token until /me has been refreshed.
    server.use(http.get(`${API}/me`, ({ request }) => (request.headers.get('authorization') ? HttpResponse.json(completeUser) : HttpResponse.json({ message: 'x' }, { status: 401 }))))
    renderApp('/home')
    await screen.findByText(/hi, asha/i)
    expect((await connectedSocket()).token()).toBe('access-1')
  })

  describe('when the server rejects the token (connect_error)', () => {
    it('refreshes the token once and reconnects; a second failure in a row does not loop', async () => {
      signedInAs(completeUser)
      let refreshes = 0
      server.use(http.post(`${API}/auth/refresh`, () => (refreshes++, HttpResponse.json({ accessToken: `fresh-${refreshes}`, refreshToken: `r-${refreshes}` }))))
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      socket.active = false // socket.io: a denied handshake does not retry by itself
      const before = refreshes

      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await vi.waitFor(() => expect(socket.connectCalls).toBe(1))
      expect(refreshes).toBe(before + 1)
      expect(socket.token()).toBe(`fresh-${refreshes}`)

      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(socket.connectCalls).toBe(1)
      expect(refreshes).toBe(before + 1)

      act(() => socket.emit('connect')) // a good connection resets the allowance
      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await vi.waitFor(() => expect(socket.connectCalls).toBe(2))
    })

    it('leaves a network-type failure to socket.io, which reconnects by itself', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      act(() => socket.emit('connect_error', new Error('xhr poll error'))) // socket.active stays true
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(socket.connectCalls).toBe(0)
    })

    it('does not reconnect when the refresh is refused (the session is over)', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      server.use(http.post(`${API}/auth/refresh`, () => HttpResponse.json({ message: 'revoked' }, { status: 401 })))
      const socket = await connectedSocket()
      socket.active = false
      act(() => socket.emit('connect_error', new Error('jwt expired')))
      expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
      expect(socket.connectCalls).toBe(0)
      expect(socket.disconnected).toBe(true)
    })
  })

  describe('when the server disconnects the socket (it does not reconnect by itself)', () => {
    it('checks the session once with GET /me, then reconnects once', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      let meCalls = 0
      server.use(http.get(`${API}/me`, () => (meCalls++, HttpResponse.json(completeUser))))
      await act(async () => socket.serverDisconnects())
      await vi.waitFor(() => expect(socket.connectCalls).toBe(1))
      expect(meCalls).toBe(1)
    })

    it('does not reconnect when the account turns out to be suspended: the session ends with the notice', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      server.use(http.get(`${API}/me`, () => HttpResponse.json({ statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' }, { status: 403 })))
      await act(async () => socket.serverDisconnects())
      expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
      expect(screen.getByText('Your account has been suspended')).toBeInTheDocument()
      expect(socket.connectCalls).toBe(0)
      expect(socket.disconnected).toBe(true)
    })

    it('does not reconnect when the session was revoked (401, and the refresh is refused)', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      server.use(
        http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
        http.post(`${API}/auth/refresh`, () => HttpResponse.json({ message: 'revoked' }, { status: 401 })),
      )
      await act(async () => socket.serverDisconnects())
      expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
      expect(socket.connectCalls).toBe(0)
    })

    it('leaves other drops (network) to socket.io: no /me call', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      const me = vi.fn()
      server.use(http.get(`${API}/me`, () => (me(), HttpResponse.json(completeUser))))
      await act(async () => socket.connectionDrops())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(me).not.toHaveBeenCalled()
      expect(socket.connectCalls).toBe(0)
    })
  })

  describe('reconnecting', () => {
    it('reloads the notifications after a reconnect, not after the first connect', async () => {
      signedInAs(completeUser)
      let unread = 0
      let calls = 0
      server.use(http.get(`${API}/notifications`, () => (calls++, HttpResponse.json({ items: [], unreadCount: unread }))))
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      await vi.waitFor(() => expect(calls).toBe(1))
      await act(async () => socket.serverConnects())
      expect(calls).toBe(1)
      unread = 4
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      expect(await screen.findByRole('link', { name: 'Notifications, 4 unread' })).toBeInTheDocument()
    })

    it('retries the refresh with a growing pause when it fails for a network reason, then reconnects', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      let refreshes = 0
      let works = false
      server.use(http.post(`${API}/auth/refresh`, () => (refreshes++, works ? HttpResponse.json({ accessToken: 'later', refreshToken: 'r-later' }) : HttpResponse.error())))
      socket.active = false
      // (vi.waitFor moves fake time forward, so the clock is driven by hand here.)
      const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await advance(100)
      expect(refreshes).toBe(1)
      expect(socket.connectCalls).toBe(0)

      await advance(4_800)
      expect(refreshes).toBe(1) // first pause is 5 s
      await advance(300)
      expect(refreshes).toBe(2)

      await advance(14_000)
      expect(refreshes).toBe(2) // second pause is 15 s
      works = true
      await advance(1_500)
      expect(refreshes).toBe(3)
      expect(socket.connectCalls).toBe(1)
      expect(socket.token()).toBe('later')
      await advance(120_000)
      expect(refreshes).toBe(3) // stopped retrying
    })

    it('does not retry when the refresh is refused with 401', async () => {
      signedInAs(completeUser)
      renderApp('/home')
      await screen.findByText(/hi, asha/i)
      const socket = await connectedSocket()
      let refreshes = 0
      server.use(http.post(`${API}/auth/refresh`, () => (refreshes++, HttpResponse.json({ message: 'revoked' }, { status: 401 }))))
      socket.active = false
      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await screen.findByRole('heading', { name: /log in/i })
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(refreshes).toBe(1)
    })

    it('stops retrying after logout', async () => {
      signedInAs(completeUser)
      server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })))
      renderApp('/me')
      await screen.findByRole('heading', { name: /asha rao/i })
      const socket = await connectedSocket()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      let refreshes = 0
      server.use(http.post(`${API}/auth/refresh`, () => (refreshes++, HttpResponse.error())))
      socket.active = false
      act(() => socket.emit('connect_error', new Error('jwt expired')))
      await vi.waitFor(() => expect(refreshes).toBe(1))
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Log out' }))
      await act(async () => vi.advanceTimersByTimeAsync(70_000))
      expect(refreshes).toBe(1)
    })
  })
})

describe('groups summary', () => {
  /** Serve GET /groups; returns how many times it was asked. */
  function serveGroups(items: unknown[] = []) {
    const asked = { count: 0 }
    server.use(http.get(`${API}/groups`, () => (asked.count++, HttpResponse.json(items))))
    return asked
  }
  const homeLoaded = async () => {
    renderApp('/home')
    await screen.findByText(/hi, asha/i)
    await connectedSocket()
  }

  beforeEach(() => signedInAs(completeUser))

  it('loads the groups once when a user logs in', async () => {
    const asked = serveGroups()
    await homeLoaded()
    await vi.waitFor(() => expect(asked.count).toBe(1))
  })

  it('does not ask for groups for a visitor who is not logged in', async () => {
    const asked = serveGroups()
    localStorage.clear() // no stored session: a visitor
    renderApp('/')
    await screen.findAllByRole('link', { name: /plan a trip/i })
    expect(asked.count).toBe(0)
  })

  it('reloads the groups when the server sends group-updated', async () => {
    const asked = serveGroups()
    await homeLoaded()
    await vi.waitFor(() => expect(asked.count).toBe(1))
    await act(async () => (await connectedSocket()).emit('group-updated', { tripId: 'g1' }))
    await vi.waitFor(() => expect(asked.count).toBe(2))
  })

  it('reloads once, a second after the last group-message, however many arrive', async () => {
    const asked = serveGroups()
    await homeLoaded()
    await vi.waitFor(() => expect(asked.count).toBe(1))
    const socket = await connectedSocket()
    for (let i = 0; i < 3; i++) await act(async () => socket.emit('group-message', { tripId: 'g1', message: { id: `m${i}` } }))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(asked.count).toBe(1) // still waiting
    await vi.waitFor(() => expect(asked.count).toBe(2), { timeout: 2500 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(asked.count).toBe(2)
  })

  it('reloads the groups after the connection comes back (not on the first connect)', async () => {
    const asked = serveGroups()
    await homeLoaded()
    const socket = await connectedSocket()
    await vi.waitFor(() => expect(asked.count).toBe(1))
    await act(async () => socket.serverConnects())
    expect(asked.count).toBe(1)
    await act(async () => socket.connectionDrops())
    await act(async () => socket.serverConnects())
    await vi.waitFor(() => expect(asked.count).toBe(2))
  })
})

describe('plan-updated', () => {
  it('reaches the pages that listen for it, with the scope the server sent', async () => {
    signedInAs(completeUser)
    const heard = vi.fn()
    function Listener() {
      useSocketEvent('plan-updated', heard)
      return <p>listening</p>
    }
    render(
      <MemoryRouter>
        <AuthProvider>
          <RealtimeProvider>
            <Listener />
          </RealtimeProvider>
        </AuthProvider>
      </MemoryRouter>,
    )
    await screen.findByText('listening')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    await act(async () => (await connectedSocket()).emit('plan-updated', { requestId: 'r1', tripId: null }))
    expect(heard).toHaveBeenCalledWith({ requestId: 'r1', tripId: null })
  })
})
