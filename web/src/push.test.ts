import { readFileSync } from 'node:fs'
import { enablePush, disablePush, pushSupport, savedPushEndpoint, syncPush } from './push'
import { ENDPOINT, servePush, stubPushBrowser, WEB_PUSH_KEY } from './test/push'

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
