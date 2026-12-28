import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { useEffect, useState } from 'react'
import { api, ApiError, errorMessages } from './api'

const ENDPOINT_KEY = 'saathi.pushEndpoint'
export const PROMPT_DISMISSED_KEY = 'saathi.pushPromptDismissed'

/**
 * `native`: the Android app (Firebase Cloud Messaging; the saved "endpoint" is the FCM token).
 * `ios-home-screen`: iPhone and iPad allow push only in the app added to the Home Screen, not in a Safari tab.
 */
export type PushSupport = 'native' | 'web' | 'ios-home-screen' | 'unsupported'

/** `webPushKey` is null when Web Push is off on the server; `fcm` is false when Android push is off. */
interface PushConfig {
  webPushKey: string | null
  fcm: boolean
}

export function pushSupport(): PushSupport {
  if (Capacitor.isNativePlatform()) return Capacitor.getPlatform() === 'android' ? 'native' : 'unsupported'
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  if (iOS && !standalone) return 'ios-home-screen'
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'web' : 'unsupported'
}

export const savedPushEndpoint = () => localStorage.getItem(ENDPOINT_KEY)

const currentPermission = (): NotificationPermission => ('Notification' in window ? Notification.permission : 'default')

const getPushConfig = () => api<PushConfig>('/push/config')

// The plugin says `prompt` or `prompt-with-rationale` for "not asked yet" and "asked once, denied once".
async function readPermission(): Promise<NotificationPermission> {
  if (pushSupport() !== 'native') return currentPermission()
  const { receive } = await PushNotifications.checkPermissions()
  return receive === 'granted' || receive === 'denied' ? receive : 'default'
}

/** Asks Firebase for this device's token. The plugin only reports it through an event, so wait for that event. */
async function nativeToken(): Promise<string> {
  let onToken!: (token: string) => void
  let onError!: (error: Error) => void
  const result = new Promise<string>((resolve, reject) => ((onToken = resolve), (onError = reject)))
  const handles = [
    await PushNotifications.addListener('registration', ({ value }) => onToken(value)),
    await PushNotifications.addListener('registrationError', ({ error }) => onError(new Error(error))),
  ]
  try {
    await PushNotifications.register()
    return await result
  } finally {
    handles.forEach((handle) => void handle.remove())
  }
}

async function registerNative() {
  const token = await nativeToken()
  try {
    await api('/push/subscriptions', { method: 'POST', body: { kind: 'FCM', endpoint: token } })
  } catch (e) {
    PushNotifications.unregister().catch(() => {}) // no server row, so do not keep the token
    throw e
  }
  localStorage.setItem(ENDPOINT_KEY, token)
}

async function enableNative(): Promise<NotificationPermission> {
  const { receive } = await PushNotifications.requestPermissions()
  if (receive !== 'granted') return 'denied'
  await PushNotifications.createChannel({ id: 'saathi', name: 'Matches and messages', importance: 4 }) // the id the server names in each message
  await registerNative()
  return 'granted'
}

/**
 * A tap on a notification (also the one that opened the app from closed) opens the page the payload names.
 * Only a page of this app is opened; anything that points elsewhere is ignored. Returns the function that stops listening.
 */
export function onPushTap(go: (path: string) => void) {
  if (pushSupport() !== 'native') return undefined
  const home = new URL('https://saathi.invalid/')
  const handle = PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const url = notification.data?.url
    const target = typeof url === 'string' ? new URL(url, home) : null
    if (target?.origin === home.origin) go(target.pathname + target.search)
  })
  return () => void handle.then((listener) => listener.remove())
}

// pushManager.subscribe wants the server key as bytes; not every browser accepts the base64url string.
function keyBytes(base64url: string) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

const getSubscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription()

async function register(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON()
  await api('/push/subscriptions', { method: 'POST', body: { kind: 'WEB', endpoint, p256dh: keys?.p256dh, auth: keys?.auth } })
  localStorage.setItem(ENDPOINT_KEY, endpoint!)
}

/** Must run inside a click: browsers only show the permission dialog after a tap. */
export async function enablePush(webPushKey: string | null): Promise<NotificationPermission> {
  if (pushSupport() === 'native') return enableNative()
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(webPushKey!) })
  try {
    await register(subscription)
  } catch (e) {
    subscription.unsubscribe().catch(() => {}) // no server row, so do not leave a browser subscription behind
    throw e
  }
  return permission
}

/** Forget this device's subscription in the browser or Firebase (not on the server). */
export function forgetPushLocally() {
  const endpoint = savedPushEndpoint()
  localStorage.removeItem(ENDPOINT_KEY)
  // Only when a token was saved: without Firebase set up, unregister() crashes the app natively.
  if (pushSupport() === 'native' && endpoint) PushNotifications.unregister().catch(() => {})
  if (pushSupport() === 'web') getSubscription().then((subscription) => subscription?.unsubscribe()).catch(() => {})
}

export async function disablePush() {
  const endpoint = savedPushEndpoint()
  if (endpoint) await api('/push/subscriptions', { method: 'DELETE', body: { endpoint } })
  if (pushSupport() === 'native') await PushNotifications.unregister()
  else await (await getSubscription())?.unsubscribe()
  localStorage.removeItem(ENDPOINT_KEY)
}

/** On app start while signed in: tell the server about the current subscription or token (either may have rotated). */
export async function syncPush() {
  const support = pushSupport()
  if (!savedPushEndpoint() || (support !== 'web' && support !== 'native')) return
  if (support === 'native') {
    if ((await readPermission()) !== 'granted') localStorage.removeItem(ENDPOINT_KEY)
    else if ((await getPushConfig()).fcm) await registerNative() // register() crashes the app when Firebase is not set up, so only when the server has FCM on
    return
  }
  const subscription = currentPermission() === 'granted' ? await getSubscription() : null
  if (subscription) await register(subscription)
  else localStorage.removeItem(ENDPOINT_KEY) // permission was taken back, or the browser dropped the subscription
}

/** What the notification card and the Settings switch need. `available` is false until the server says push is on. */
export function usePush() {
  const [support] = useState(pushSupport)
  const [config, setConfig] = useState<PushConfig | null>(null)
  // The Android app can only read its permission asynchronously; `null` keeps push hidden until it is known.
  const [permission, setPermission] = useState<NotificationPermission | null>(support === 'native' ? null : currentPermission)
  const [enabled, setEnabled] = useState(() => savedPushEndpoint() !== null)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  useEffect(() => {
    if (support === 'unsupported') return
    let stale = false
    getPushConfig().then((found) => !stale && setConfig(found), () => {}) // a failed lookup keeps push hidden
    if (support === 'native') readPermission().then((found) => !stale && setPermission(found), () => {})
    return () => {
      stale = true
    }
  }, [support])

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setErrors([])
    try {
      await work()
    } catch (e) {
      setErrors(e instanceof ApiError && e.status === 400 ? ['This browser cannot receive notifications from Saathi.'] : errorMessages(e))
    }
    setPermission(await readPermission().catch(currentPermission))
    setBusy(false)
  }

  return {
    support,
    available: permission !== null && (support === 'native' ? config?.fcm === true : config?.webPushKey != null),
    permission,
    enabled: enabled && permission === 'granted',
    busy,
    errors,
    enable: () => run(async () => setEnabled((await enablePush(config!.webPushKey)) === 'granted')),
    disable: () => run(async () => (await disablePush(), setEnabled(false))),
  }
}
