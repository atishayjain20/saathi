import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Capacitor } from '@capacitor/core'
import { http, HttpResponse } from 'msw'
import { API, completeUser, groupDetail, renderApp, requestItem, signedInAs, chatMessage } from '../test/utils'
import { position, stubGeolocation } from '../test/geolocation'
import { server } from '../test/setup'
import { connectedSocket } from '../test/fakeSocket'
import { loadShares, saveShares, type StoredShare } from './liveShares'
import { saveContacts } from './contacts'

const live = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  status: vi.fn(),
}))
vi.mock('../native/liveLocation', () => ({ LiveLocation: live }))

const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString()
const started = (over: Record<string, unknown> = {}) => ({
  share: { id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null },
  deviceKey: 'device-key',
  linkToken: 'link-token',
  ...over,
})

function serveShares({ enabled = true, mine = [] as unknown[], create = started() as object } = {}) {
  const calls = { create: [] as unknown[], stop: [] as string[], points: [] as { key: string | null; body: unknown }[], end: [] as string[] }
  server.use(
    http.get(`${API}/blocks`, () => HttpResponse.json([])), // Settings lists them
    http.get(`${API}/location-shares/config`, () => HttpResponse.json({ enabled })),
    http.get(`${API}/location-shares/mine`, () => HttpResponse.json(mine)),
    http.get(`${API}/location-shares`, () => HttpResponse.json([])),
    http.post(`${API}/location-shares`, async ({ request }) => (calls.create.push(await request.json()), HttpResponse.json(create, { status: 201 }))),
    http.post(`${API}/location-shares/:id/stop`, ({ params }) => (calls.stop.push(String(params.id)), new HttpResponse(null, { status: 204 }))),
    http.post(`${API}/location-shares/:id/points`, async ({ request }) => (calls.points.push({ key: request.headers.get('x-share-key'), body: await request.json() }), new HttpResponse(null, { status: 204 }))),
    http.post(`${API}/location-shares/:id/end`, ({ params }) => (calls.end.push(String(params.id)), new HttpResponse(null, { status: 204 }))),
  )
  return calls
}

const stored = (over: Partial<StoredShare> = {}): StoredShare => ({ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), key: 'device-key', linkToken: 'link-token', label: 'anyone with your family link', ...over })

async function startFamilyShare(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Share with family' }))
  const dialog = await screen.findByRole('dialog', { name: 'Share live location' })
  await user.click(within(dialog).getByRole('button', { name: 'Start sharing' }))
  return dialog
}

describe('live location sharing', () => {
  beforeEach(() => {
    signedInAs(completeUser)
    live.requestPermissions.mockResolvedValue({ location: 'granted', notifications: 'granted' })
    live.checkPermissions.mockResolvedValue({ location: 'prompt', notifications: 'prompt' })
    live.start.mockResolvedValue(undefined)
    live.stop.mockResolvedValue(undefined)
  })
  afterEach(() => Object.values(live).forEach((fn) => fn.mockReset()))

  describe('when the server has the feature off', () => {
    it('shows no live location entry on Settings, in a chat or in a group', async () => {
      serveShares({ enabled: false })
      server.use(
        http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
        http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      renderApp('/settings')
      await screen.findByRole('heading', { name: 'Emergency contacts' })
      expect(screen.queryByRole('button', { name: 'Share with family' })).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Live location' })).not.toBeInTheDocument()
      // A chat menu must not offer it either.
      const { unmount } = renderApp('/chat/r1')
      await screen.findByRole('heading', { name: /meera nair/i })
      await user.click(screen.getAllByRole('button', { name: 'More' }).at(-1)!)
      expect(screen.queryByRole('button', { name: 'Share live location' })).not.toBeInTheDocument()
      unmount()
    })
  })

  describe('starting a family link on the web', () => {
    it('shows the disclosure before any location permission is requested, and asks nothing when the person says Not now', async () => {
      const geo = stubGeolocation()
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      const dialog = await startFamilyShare(user)
      expect(dialog).toHaveAccessibleName('Saathi uses your location')
      expect(dialog).toHaveTextContent('Live location')
      expect(dialog).toHaveTextContent('SOS')
      expect(dialog).toHaveTextContent('1, 4 or 8 hours')
      expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Not now' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      expect(calls.create).toEqual([])
    })

    it('says the page must stay open, then creates a 1 hour share after Continue and shows the link', async () => {
      const geo = stubGeolocation()
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await user.click(await screen.findByRole('button', { name: 'Share with family' }))
      const sheet = await screen.findByRole('dialog', { name: 'Share live location' })
      expect(sheet).toHaveTextContent('Shares only while this page is open. It pauses when you switch apps or lock your phone.')
      expect(within(sheet).getByRole('radio', { name: '1 hour' })).toBeChecked()
      await user.click(within(sheet).getByRole('button', { name: 'Start sharing' }))
      await user.click(await screen.findByRole('button', { name: 'Continue' }))
      expect(await screen.findByText(/live#link-token/)).toBeInTheDocument()
      expect(geo.geolocation.getCurrentPosition).toHaveBeenCalled()
      expect(calls.create).toEqual([{ audience: 'LINK', durationHours: 1 }])
      expect(loadShares(completeUser.id)).toMatchObject([{ id: 's1', key: 'device-key', linkToken: 'link-token', audience: 'LINK' }])
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument()
    })

    it('sends the chosen duration', async () => {
      stubGeolocation({ permission: 'granted' })
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await user.click(await screen.findByRole('button', { name: 'Share with family' }))
      await user.click(await screen.findByRole('radio', { name: '8 hours' }))
      await user.click(screen.getByRole('button', { name: 'Start sharing' }))
      await screen.findByText(/live#link-token/)
      expect(calls.create).toEqual([{ audience: 'LINK', durationHours: 8 }])
    })

    it('does not ask for the disclosure again once it was shown, or when location is already allowed', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
      expect(await screen.findByText(/live#link-token/)).toBeInTheDocument()
    })

    it('does not create a share when the person refuses the location permission', async () => {
      stubGeolocation({ fix: null, errorCode: 1 })
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      await user.click(await screen.findByRole('button', { name: 'Continue' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/location is blocked/i)
      expect(calls.create).toEqual([])
    })

    it('tells the person what happened and points to SOS when the server cannot be reached', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares()
      server.use(http.post(`${API}/location-shares`, () => HttpResponse.json({ statusCode: 503, message: 'down' }, { status: 503 })))
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not start sharing. Use SOS to send your location by SMS.')
      expect(loadShares(completeUser.id)).toEqual([])
    })

    it('shows the server\'s own reason for a refusal, such as the limit of 3', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares()
      server.use(http.post(`${API}/location-shares`, () => HttpResponse.json({ statusCode: 409, message: 'You can share with up to 3 at a time' }, { status: 409 })))
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      expect(await screen.findByRole('alert')).toHaveTextContent('You can share with up to 3 at a time')
    })

    it('says it can take up to a minute while the server wakes up', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares()
      server.use(http.post(`${API}/location-shares`, async () => (await new Promise(() => {}), HttpResponse.json({}))))
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      expect(await screen.findByText(/this can take up to a minute if Saathi was asleep/i)).toBeInTheDocument()
    })

    it('offers the link by SMS to the emergency contacts and on WhatsApp', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares()
      saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      await screen.findByText(/live#link-token/)
      expect(screen.getByRole('button', { name: 'Send by SMS to my emergency contacts' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Send on WhatsApp' })).toBeInTheDocument()
    })
  })

  describe('the foreground watcher (web and iPhone)', () => {
    it('posts the first point at once with the device key, and later ones only after 50 m or 120 s', async () => {
      const geo = stubGeolocation({ permission: 'granted' })
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      await screen.findByText(/live#link-token/)
      expect(geo.watchersRunning()).toBe(1)
      const t = Date.now()
      await act(async () => geo.moveTo(position(12.9716, 77.5946, 20, t)))
      await vi.waitFor(() => expect(calls.points).toHaveLength(1))
      expect(calls.points[0].key).toBe('device-key')
      await act(async () => geo.moveTo(position(12.9717, 77.5946, 20, t + 20_000))) // about 11 m, 20 s
      await act(async () => geo.moveTo(position(12.9725, 77.5946, 20, t + 40_000))) // about 100 m
      await vi.waitFor(() => expect(calls.points).toHaveLength(2))
      expect(calls.points[1].body).toMatchObject({ lat: 12.9725 })
    })

    it('stops sharing on the server and the device from the banner, and stops the watcher', async () => {
      const geo = stubGeolocation({ permission: 'granted' })
      const calls = serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await startFamilyShare(user)
      await user.click(await screen.findByRole('button', { name: 'Close' }))
      const banner = await screen.findByRole('status', { name: /live location/i })
      expect(banner).toHaveTextContent(/You are sharing live location with anyone with your family link/)
      await user.click(within(banner).getByRole('button', { name: 'Stop' }))
      await vi.waitFor(() => expect(calls.stop).toEqual(['s1']))
      await vi.waitFor(() => expect(screen.queryByRole('status', { name: /live location/i })).not.toBeInTheDocument())
      expect(loadShares(completeUser.id)).toEqual([])
      await vi.waitFor(() => expect(geo.watchersRunning()).toBe(0))
    })

    it('drops a share the server says is gone', async () => {
      const geo = stubGeolocation({ permission: 'granted' })
      serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      server.use(http.post(`${API}/location-shares/s1/points`, () => new HttpResponse(null, { status: 410 })))
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      await screen.findByRole('status', { name: /live location/i })
      await act(async () => geo.moveTo(position()))
      await vi.waitFor(() => expect(screen.queryByRole('status', { name: /live location/i })).not.toBeInTheDocument())
      expect(loadShares(completeUser.id)).toEqual([])
    })

    it('picks up shares saved on this phone after a reload and keeps posting', async () => {
      const geo = stubGeolocation({ permission: 'granted' })
      const calls = serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      await screen.findByRole('status', { name: /live location/i })
      await vi.waitFor(() => expect(geo.watchersRunning()).toBe(1))
      await act(async () => geo.moveTo(position()))
      await vi.waitFor(() => expect(calls.points).toHaveLength(1))
    })
  })

  describe('reconciling with the server', () => {
    it('forgets a local share the server no longer has, and shows one another device of mine started', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares({ mine: [{ id: 'other', audience: 'GROUP', requestId: null, tripId: 'g1', expiresAt: inOneHour(), pointAt: null }] })
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      const banner = await screen.findByText(/with your group/i)
      expect(banner).toBeInTheDocument()
      expect(screen.queryByText(/family link/i)).not.toBeInTheDocument()
      expect(loadShares(completeUser.id).map((s) => s.id)).toEqual(['other'])
    })

    it('hides the banner while the feature is off', async () => {
      serveShares({ enabled: false })
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      await screen.findByRole('heading', { name: 'Emergency contacts' })
      expect(screen.queryByRole('status', { name: /live location/i })).not.toBeInTheDocument()
    })
  })

  describe('on the Android app with the native plugin', () => {
    beforeEach(() => {
      vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
      vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true)
    })

    it('requests the permission through the plugin after the disclosure, starts the service, and uses no page watcher', async () => {
      const geo = stubGeolocation()
      serveShares()
      const user = userEvent.setup()
      renderApp('/settings')
      await user.click(await screen.findByRole('button', { name: 'Share with family' }))
      const sheet = await screen.findByRole('dialog', { name: 'Share live location' })
      expect(sheet).toHaveTextContent('Keeps sharing when Saathi is in the background or your screen is off.')
      await user.click(within(sheet).getByRole('button', { name: 'Start sharing' }))
      expect(live.requestPermissions).not.toHaveBeenCalled() // the disclosure comes first
      await user.click(await screen.findByRole('button', { name: 'Continue' }))
      await screen.findByText(/live#link-token/)
      expect(live.requestPermissions).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(live.start).toHaveBeenCalledTimes(1))
      const options = live.start.mock.calls[0][0]
      expect(options.apiUrl).toBe(API)
      expect(options.shares).toEqual([{ id: 's1', key: 'device-key', expiresAt: expect.any(String) }])
      expect(options.notificationTitle).toBe('Sharing live location')
      expect(geo.watchersRunning()).toBe(0)
    })

    it('stops the service for that share when Stop is tapped', async () => {
      stubGeolocation({ permission: 'granted' })
      live.checkPermissions.mockResolvedValue({ location: 'granted', notifications: 'granted' })
      const calls = serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      saveShares(completeUser.id, [stored()])
      const user = userEvent.setup()
      renderApp('/settings')
      const banner = await screen.findByRole('status', { name: /live location/i })
      await user.click(within(banner).getByRole('button', { name: 'Stop' }))
      await vi.waitFor(() => expect(calls.stop).toEqual(['s1']))
      expect(live.stop).toHaveBeenCalledWith({ id: 's1' })
    })

    it('starts the service again when the app opens with shares still running', async () => {
      stubGeolocation({ permission: 'granted' })
      serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      await vi.waitFor(() => expect(live.start).toHaveBeenCalled())
      expect(live.start.mock.calls.at(-1)![0].shares.map((s: { id: string }) => s.id)).toEqual(['s1'])
    })

    it('falls back to the page watcher when the service cannot start', async () => {
      const geo = stubGeolocation({ permission: 'granted' })
      serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      live.start.mockRejectedValue(new Error('no permission'))
      saveShares(completeUser.id, [stored()])
      renderApp('/settings')
      await vi.waitFor(() => expect(geo.watchersRunning()).toBe(1))
    })
  })

  describe('in a 1:1 chat', () => {
    it('shares with the other person from the chat menu and shows who sees it', async () => {
      stubGeolocation({ permission: 'granted' })
      const calls = serveShares({ create: started({ share: { id: 's2', audience: 'MATCH', requestId: 'r1', tripId: null, expiresAt: inOneHour(), pointAt: null }, linkToken: undefined }) })
      server.use(
        http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
        http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([chatMessage('m1', 'Hi')])),
      )
      const user = userEvent.setup()
      renderApp('/chat/r1')
      await screen.findByRole('heading', { name: /meera nair/i })
      await user.click(screen.getByRole('button', { name: 'More' }))
      await user.click(await screen.findByRole('button', { name: 'Share live location' }))
      const sheet = await screen.findByRole('dialog', { name: 'Share live location' })
      expect(sheet).toHaveTextContent('Meera Nair')
      await user.click(within(sheet).getByRole('button', { name: 'Start sharing' }))
      await vi.waitFor(() => expect(calls.create).toEqual([{ audience: 'MATCH', requestId: 'r1', durationHours: 1 }]))
      // The sheet closes by itself: the banner is the confirmation, and there is no link to copy.
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(await screen.findByRole('status', { name: /live location/i })).toHaveTextContent('You are sharing live location with Meera Nair')
      // The chat's menu now says so.
      await user.click(screen.getByRole('button', { name: 'More' }))
      expect(screen.queryByRole('button', { name: 'Share live location' })).not.toBeInTheDocument()
    })
  })

  describe('in a group', () => {
    it('shares with the group from the group menu', async () => {
      stubGeolocation({ permission: 'granted' })
      const calls = serveShares({ create: started({ share: { id: 's3', audience: 'GROUP', requestId: null, tripId: 'g1', expiresAt: inOneHour(), pointAt: null }, linkToken: undefined }) })
      server.use(
        http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
        http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      renderApp('/groups/g1')
      await screen.findByRole('heading', { name: 'Manali group' })
      await user.click(screen.getByRole('button', { name: 'More' }))
      await user.click(await screen.findByRole('button', { name: 'Share live location' }))
      const sheet = await screen.findByRole('dialog', { name: 'Share live location' })
      await user.click(within(sheet).getByRole('button', { name: 'Start sharing' }))
      await vi.waitFor(() => expect(calls.create).toEqual([{ audience: 'GROUP', tripId: 'g1', durationHours: 1 }]))
    })
  })

  describe('logging out', () => {
    it('ends each share with its device key, forgets the shares and the emergency contacts, and stops the native service', async () => {
      vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
      vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true)
      stubGeolocation({ permission: 'granted' })
      const calls = serveShares({ mine: [{ id: 's1', audience: 'LINK', requestId: null, tripId: null, expiresAt: inOneHour(), pointAt: null }] })
      server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })))
      saveShares(completeUser.id, [stored()])
      saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
      const user = userEvent.setup()
      renderApp('/me')
      await screen.findByRole('heading', { name: /asha rao/i })
      await user.click(screen.getByRole('button', { name: 'Log out' }))
      await screen.findByRole('heading', { name: /log in/i })
      await vi.waitFor(() => expect(calls.end).toEqual(['s1']))
      expect(live.stop).toHaveBeenCalled()
      expect(localStorage.getItem('saathi.liveShares')).toBeNull()
      expect(localStorage.getItem('saathi.emergencyContacts')).toBeNull()
    })

    it('keeps the emergency contacts when the session only expires', async () => {
      stubGeolocation({ permission: 'granted' })
      saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
      server.use(
        http.get(`${API}/me`, () => HttpResponse.json({ statusCode: 401 }, { status: 401 })),
        http.post(`${API}/auth/refresh`, () => HttpResponse.json({ statusCode: 401 }, { status: 401 })),
      )
      renderApp('/home')
      await screen.findByRole('heading', { name: /log in/i })
      expect(localStorage.getItem('saathi.emergencyContacts')).not.toBeNull()
    })
  })

  describe('socket', () => {
    it('reloads the banner when the socket reconnects', async () => {
      stubGeolocation({ permission: 'granted' })
      const calls = serveShares()
      let mineCalls = 0
      server.use(http.get(`${API}/location-shares/mine`, () => (mineCalls++, HttpResponse.json([]))))
      renderApp('/settings')
      const socket = await connectedSocket()
      await vi.waitFor(() => expect(mineCalls).toBe(1))
      await act(async () => {
        socket.emit('connect')
        socket.emit('connect')
      })
      await vi.waitFor(() => expect(mineCalls).toBeGreaterThan(1))
      expect(calls.create).toEqual([])
    })
  })
})
