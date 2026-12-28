import { readFileSync } from 'node:fs'
import { Capacitor } from '@capacitor/core'
import { http, HttpResponse } from 'msw'
import { enablePush, disablePush, forgetPushLocally, onPushTap, pushSupport, savedPushEndpoint, syncPush } from './push'
import { server } from './test/setup'
import { API } from './test/utils'
import { ENDPOINT, servePush, stubPushBrowser, WEB_PUSH_KEY } from './test/push'
import { emit, PushNotifications, removed, stubNativePush, TOKEN } from './test/fakePushPlugin'

vi.mock('@capacitor/push-notifications', async () => await import('./test/fakePushPlugin'))

describe('pushSupport', () => {
  it('is unsupported in a browser with no service worker or push', () => {
    expect(pushSupport()).toBe('unsupported')
  })

  it('is web when the browser has service workers, PushManager and Notification', () => {
    stubPushBrowser()
    expect(pushSupport()).toBe('web')
  })

  it('asks an iPhone in a Safari tab to add Saathi to the Home Screen first, and treats the Home Screen app as web', () => {
    stubPushBrowser()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15')
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    expect(pushSupport()).toBe('ios-home-screen')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(pushSupport()).toBe('web')
  })
})

describe('enablePush', () => {
  it('asks permission, subscribes with the decoded server key, registers the subscription and remembers the endpoint', async () => {
    const { pushManager, notification } = stubPushBrowser()
    const calls = servePush()
    await expect(enablePush(WEB_PUSH_KEY)).resolves.toBe('granted')
    expect(notification.requestPermission).toHaveBeenCalledTimes(1)
    const options = pushManager.subscribe.mock.calls[0][0]
    expect(options.userVisibleOnly).toBe(true)
    expect(options.applicationServerKey).toBeInstanceOf(Uint8Array)
    expect(options.applicationServerKey).toHaveLength(65) // an uncompressed P-256 public key
    expect(calls.registered).toEqual([{ kind: 'WEB', endpoint: ENDPOINT, p256dh: 'P256', auth: 'AUTH' }])
    expect(savedPushEndpoint()).toBe(ENDPOINT)
  })

  it('does not subscribe or register when the person blocks the permission', async () => {
    const { pushManager } = stubPushBrowser({ answer: 'denied' })
    const calls = servePush()
    await expect(enablePush(WEB_PUSH_KEY)).resolves.toBe('denied')
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(calls.registered).toEqual([])
    expect(savedPushEndpoint()).toBeNull()
  })
})

describe('disablePush', () => {
  it('deletes the registration, unsubscribes the browser and forgets the endpoint', async () => {
    const { subscription } = stubPushBrowser({ permission: 'granted', existing: true })
    const calls = servePush()
    localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
    await disablePush()
    expect(calls.removed).toEqual([{ endpoint: ENDPOINT }])
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(savedPushEndpoint()).toBeNull()
  })
})

describe('syncPush', () => {
  it('does nothing when push was never turned on on this device', async () => {
    const { pushManager } = stubPushBrowser({ permission: 'granted', existing: true })
    const calls = servePush()
    await syncPush()
    expect(pushManager.getSubscription).not.toHaveBeenCalled()
    expect(calls.registered).toEqual([])
  })

  it('registers the current subscription again when push is on (the endpoint may have changed)', async () => {
    stubPushBrowser({ permission: 'granted', existing: true })
    const calls = servePush()
    localStorage.setItem('saathi.pushEndpoint', 'https://fcm.googleapis.com/fcm/send/old')
    await syncPush()
    expect(calls.registered).toEqual([{ kind: 'WEB', endpoint: ENDPOINT, p256dh: 'P256', auth: 'AUTH' }])
    expect(savedPushEndpoint()).toBe(ENDPOINT)
  })

  it('forgets the saved endpoint when the permission was taken back', async () => {
    stubPushBrowser({ permission: 'denied', existing: true })
    const calls = servePush()
    localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
    await syncPush()
    expect(calls.registered).toEqual([])
    expect(savedPushEndpoint()).toBeNull()
  })
})

describe('native (Android app)', () => {
  const fcmOn = { webPushKey: null, fcm: true }
  beforeEach(() => stubNativePush())

  it('is native on the Android app, whatever the WebView offers', () => {
    expect(pushSupport()).toBe('native')
  })

  it('asks permission, creates the channel, gets a token and registers it as FCM, in that order', async () => {
    const calls = servePush(fcmOn)
    await expect(enablePush(null)).resolves.toBe('granted')
    expect(PushNotifications.createChannel).toHaveBeenCalledWith({ id: 'saathi', name: 'Matches and messages', importance: 4 })
    const order = [PushNotifications.requestPermissions, PushNotifications.createChannel, PushNotifications.register].map((fn) => fn.mock.invocationCallOrder[0])
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(calls.registered).toEqual([{ kind: 'FCM', endpoint: TOKEN }])
    expect(savedPushEndpoint()).toBe(TOKEN)
    expect(removed).toEqual(['registration', 'registrationError']) // no listener is left behind
  })

  it('does not register when the person blocks the permission', async () => {
    stubNativePush({ answer: 'denied' })
    const calls = servePush(fcmOn)
    await expect(enablePush(null)).resolves.toBe('denied')
    expect(PushNotifications.register).not.toHaveBeenCalled()
    expect(calls.registered).toEqual([])
    expect(savedPushEndpoint()).toBeNull()
  })

  it('throws and registers nothing when Firebase cannot give a token', async () => {
    stubNativePush({ registrationError: 'SERVICE_NOT_AVAILABLE' })
    const calls = servePush(fcmOn)
    await expect(enablePush(null)).rejects.toThrow('SERVICE_NOT_AVAILABLE')
    expect(calls.registered).toEqual([])
    expect(savedPushEndpoint()).toBeNull()
  })

  it('gives the token back to Firebase when the server refuses the registration', async () => {
    servePush(fcmOn)
    server.use(http.post(`${API}/push/subscriptions`, () => HttpResponse.json({ statusCode: 400, message: 'bad' }, { status: 400 })))
    await expect(enablePush(null)).rejects.toThrow()
    expect(PushNotifications.unregister).toHaveBeenCalledTimes(1)
    expect(savedPushEndpoint()).toBeNull()
  })

  it('on turn off, deletes the registration, deletes the Firebase token and forgets it', async () => {
    const calls = servePush(fcmOn)
    localStorage.setItem('saathi.pushEndpoint', TOKEN)
    await disablePush()
    expect(calls.removed).toEqual([{ endpoint: TOKEN }])
    expect(PushNotifications.unregister).toHaveBeenCalledTimes(1)
    expect(savedPushEndpoint()).toBeNull()
  })

  it('on sign out, forgets the token and deletes it in Firebase', () => {
    localStorage.setItem('saathi.pushEndpoint', TOKEN)
    forgetPushLocally()
    expect(savedPushEndpoint()).toBeNull()
    expect(PushNotifications.unregister).toHaveBeenCalledTimes(1)
  })

  it('on sign out with push never turned on, leaves Firebase alone (it may not be set up, and the call would crash the app)', () => {
    forgetPushLocally()
    expect(PushNotifications.unregister).not.toHaveBeenCalled()
  })

  describe('syncPush', () => {
    it('does nothing when push was never turned on on this device', async () => {
      stubNativePush({ permission: 'granted' })
      const calls = servePush(fcmOn)
      await syncPush()
      expect(PushNotifications.register).not.toHaveBeenCalled()
      expect(calls.registered).toEqual([])
    })

    it('registers the current token again when push is on', async () => {
      stubNativePush({ permission: 'granted' })
      const calls = servePush(fcmOn)
      localStorage.setItem('saathi.pushEndpoint', 'old-token')
      await syncPush()
      expect(calls.registered).toEqual([{ kind: 'FCM', endpoint: TOKEN }])
      expect(savedPushEndpoint()).toBe(TOKEN)
    })

    it('never calls register() while the server has FCM off (the app would crash without Firebase set up)', async () => {
      stubNativePush({ permission: 'granted' })
      const calls = servePush({ webPushKey: null, fcm: false })
      localStorage.setItem('saathi.pushEndpoint', TOKEN)
      await syncPush()
      expect(PushNotifications.register).not.toHaveBeenCalled()
      expect(calls.registered).toEqual([])
      expect(savedPushEndpoint()).toBe(TOKEN)
    })

    it('forgets the saved token when the permission was taken back', async () => {
      stubNativePush({ permission: 'denied' })
      const calls = servePush(fcmOn)
      localStorage.setItem('saathi.pushEndpoint', TOKEN)
      await syncPush()
      expect(PushNotifications.register).not.toHaveBeenCalled()
      expect(calls.registered).toEqual([])
      expect(savedPushEndpoint()).toBeNull()
    })
  })

  describe('onPushTap', () => {
    const tap = (url: unknown) => emit('pushNotificationActionPerformed', { notification: { data: { url } } })

    it('opens the page named by the notification inside the app', async () => {
      const go = vi.fn()
      onPushTap(go)
      await vi.waitFor(() => expect(PushNotifications.addListener).toHaveBeenCalled())
      tap('chat/r1')
      tap('/search?from=1')
      expect(go.mock.calls).toEqual([['/chat/r1'], ['/search?from=1']])
    })

    it.each(['https://evil.example/x', '//evil.example/x', '\\\\evil.example', 'javascript:alert(1)', undefined, 42])('ignores %s, which is not a page of the app', async (url) => {
      const go = vi.fn()
      onPushTap(go)
      await vi.waitFor(() => expect(PushNotifications.addListener).toHaveBeenCalled())
      tap(url)
      expect(go).not.toHaveBeenCalled()
    })

    it('stops listening when the screen goes away', async () => {
      const stop = onPushTap(vi.fn())!
      await vi.waitFor(() => expect(PushNotifications.addListener).toHaveBeenCalled())
      stop()
      await vi.waitFor(() => expect(removed).toEqual(['pushNotificationActionPerformed']))
    })

    it('does nothing outside the Android app', () => {
      vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false)
      expect(onPushTap(vi.fn())).toBeUndefined()
      expect(PushNotifications.addListener).not.toHaveBeenCalled()
    })
  })
})

describe('push-sw.js', () => {
  const source = readFileSync('public/push-sw.js', 'utf8')
  const scope = 'https://example.github.io/saathi/'

  function load(windows: { url: string; focus: () => Promise<unknown>; navigate: (url: string) => Promise<unknown> }[] = []) {
    const listeners: Record<string, (event: unknown) => void> = {}
    const self = {
      registration: { scope, showNotification: vi.fn(async () => {}) },
      clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => {}) },
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
    }
    new Function('self', source)(self)
    return { self, listeners }
  }
  const run = async (listener: (event: unknown) => void, event: Record<string, unknown>) => {
    let work: Promise<unknown> = Promise.resolve()
    listener({ ...event, waitUntil: (promise: Promise<unknown>) => (work = promise) })
    await work
  }

  it('always shows a notification with the title, body, tag and the app icon', async () => {
    const { self, listeners } = load()
    await run(listeners.push, { data: { json: () => ({ title: 'New match on Saathi', body: 'You matched with Asha. Say hello!', url: 'chat/r1', tag: 'match-r1' }) } })
    expect(self.registration.showNotification).toHaveBeenCalledWith('New match on Saathi', {
      body: 'You matched with Asha. Say hello!',
      tag: 'match-r1',
      icon: `${scope}icon-192.png`,
      data: { url: 'chat/r1' },
    })
  })

  it('still shows a plain notification when the payload is missing or unreadable', async () => {
    const { self, listeners } = load()
    await run(listeners.push, { data: { json: () => { throw new Error('bad') } } })
    expect(self.registration.showNotification).toHaveBeenCalledWith('Saathi', expect.objectContaining({ data: { url: '' } }))
  })

  it('on tap, opens a new window at the chat under the site base when no window is open', async () => {
    const { self, listeners } = load()
    const close = vi.fn()
    await run(listeners.notificationclick, { notification: { close, data: { url: 'chat/r1' } } })
    expect(close).toHaveBeenCalled()
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${scope}chat/r1`)
  })

  it('on tap, never opens another site, even if the payload names one', async () => {
    const { self, listeners } = load()
    await run(listeners.notificationclick, { notification: { close: vi.fn(), data: { url: '//evil.example/x' } } })
    expect(self.clients.openWindow).toHaveBeenCalledWith(scope)
  })

  it('on tap, focuses and navigates an open window of the app', async () => {
    const win = { url: `${scope}home`, focus: vi.fn(async () => win), navigate: vi.fn(async () => win) }
    const { self, listeners } = load([win])
    await run(listeners.notificationclick, { notification: { close: vi.fn(), data: { url: 'search' } } })
    expect(win.focus).toHaveBeenCalled()
    expect(win.navigate).toHaveBeenCalledWith(`${scope}search`)
    expect(self.clients.openWindow).not.toHaveBeenCalled()
  })
})
