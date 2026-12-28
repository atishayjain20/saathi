import { http, HttpResponse } from 'msw'
import { API } from './utils'
import { server } from './setup'

export const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc'
export const WEB_PUSH_KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'

/** A browser that supports Web Push (jsdom has none). `existing` is a subscription the browser already holds. */
export function stubPushBrowser({ permission = 'default', answer = 'granted', existing = false }: { permission?: NotificationPermission; answer?: NotificationPermission; existing?: boolean } = {}) {
  const subscription = {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'P256', auth: 'AUTH' } }),
    unsubscribe: vi.fn(async () => true),
  }
  const pushManager = { subscribe: vi.fn<(options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => Promise<typeof subscription>>(async () => subscription), getSubscription: vi.fn(async () => (existing ? subscription : null)) }
  const notification = {
    permission,
    requestPermission: vi.fn(async () => {
      notification.permission = answer
      return answer
    }),
  }
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('PushManager', class {})
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager }) }, configurable: true })
  return { subscription, pushManager, notification }
}

/** GET /push/config, and handlers that record the register and unregister calls. */
export function servePush(config: { webPushKey: string | null; fcm: boolean } = { webPushKey: WEB_PUSH_KEY, fcm: false }) {
  const calls = { registered: [] as unknown[], removed: [] as unknown[] }
  server.use(
    http.get(`${API}/push/config`, () => HttpResponse.json(config)),
    http.post(`${API}/push/subscriptions`, async ({ request }) => (calls.registered.push(await request.json()), new HttpResponse(null, { status: 204 }))),
    http.delete(`${API}/push/subscriptions`, async ({ request }) => (calls.removed.push(await request.json()), new HttpResponse(null, { status: 204 }))),
  )
  return calls
}
