import { Capacitor } from '@capacitor/core'
import { useEffect, useState } from 'react'
import { api, ApiError, errorMessages } from './api'

const ENDPOINT_KEY = 'saathi.pushEndpoint'
export const PROMPT_DISMISSED_KEY = 'saathi.pushPromptDismissed'

/** `ios-home-screen`: iPhone and iPad allow push only in the app added to the Home Screen, not in a Safari tab. */
export type PushSupport = 'web' | 'ios-home-screen' | 'unsupported'

// Slice 1 is the web app only; the Android app gets its own branch in slice 2.
export function pushSupport(): PushSupport {
  if (Capacitor.isNativePlatform()) return 'unsupported'
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  if (iOS && !standalone) return 'ios-home-screen'
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'web' : 'unsupported'
}

export const savedPushEndpoint = () => localStorage.getItem(ENDPOINT_KEY)

const currentPermission = (): NotificationPermission => ('Notification' in window ? Notification.permission : 'default')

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
export async function enablePush(webPushKey: string): Promise<NotificationPermission> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(webPushKey) })
  try {
    await register(subscription)
  } catch (e) {
    subscription.unsubscribe().catch(() => {}) // no server row, so do not leave a browser subscription behind
    throw e
  }
  return permission
}

/** Forget this device's subscription in the browser (not on the server). */
export function forgetPushLocally() {
  localStorage.removeItem(ENDPOINT_KEY)
  if (pushSupport() === 'web') getSubscription().then((subscription) => subscription?.unsubscribe()).catch(() => {})
}

export async function disablePush() {
  const endpoint = savedPushEndpoint()
  if (endpoint) await api('/push/subscriptions', { method: 'DELETE', body: { endpoint } })
  const subscription = await getSubscription()
  await subscription?.unsubscribe()
  localStorage.removeItem(ENDPOINT_KEY)
}

/** On app start while signed in: tell the server about the current subscription (the browser may have rotated it). */
export async function syncPush() {
  if (!savedPushEndpoint() || pushSupport() !== 'web') return
  const subscription = currentPermission() === 'granted' ? await getSubscription() : null
  if (subscription) await register(subscription)
  else localStorage.removeItem(ENDPOINT_KEY) // permission was taken back, or the browser dropped the subscription
}

/** What the notification card and the Settings switch need. `available` is false until the server says push is on. */
export function usePush() {
  const [support] = useState(pushSupport)
  const [key, setKey] = useState<string | null>(null)
  const [permission, setPermission] = useState(currentPermission)
  const [enabled, setEnabled] = useState(() => savedPushEndpoint() !== null)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  useEffect(() => {
    if (support === 'unsupported') return
    let stale = false
    api<{ webPushKey: string | null }>('/push/config').then((config) => !stale && setKey(config.webPushKey), () => {}) // a failed lookup keeps push hidden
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
    setPermission(currentPermission())
    setBusy(false)
  }

  return {
    support,
    available: support !== 'unsupported' && key !== null,
    permission,
    enabled: enabled && permission === 'granted',
    busy,
    errors,
    enable: () => run(async () => setEnabled((await enablePush(key!)) === 'granted')),
    disable: () => run(async () => (await disablePush(), setEnabled(false))),
  }
}
