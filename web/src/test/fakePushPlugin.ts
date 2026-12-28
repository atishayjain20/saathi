import { Capacitor } from '@capacitor/core'

export const TOKEN = 'fcm-token-0123456789abcdef'

type Listener = (event: unknown) => void
const listeners = new Map<string, Listener>()
export const removed: string[] = []

/** Stands in for @capacitor/push-notifications (tests mock the module with this file). */
export const PushNotifications = {
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  createChannel: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  addListener: vi.fn(),
}

/** What the native side does, e.g. the person taps a notification. */
export const emit = (name: string, event: unknown) => listeners.get(name)?.(event)

/** The Android app with push permission `permission` (the plugin's words: prompt, granted, denied); `answer` is what the person picks in the dialog. */
export function stubNativePush({ permission = 'prompt', answer = 'granted', registrationError }: { permission?: string; answer?: string; registrationError?: string } = {}) {
  listeners.clear()
  removed.length = 0
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android')
  const state = { permission }
  PushNotifications.checkPermissions.mockReset().mockImplementation(async () => ({ receive: state.permission }))
  PushNotifications.requestPermissions.mockReset().mockImplementation(async () => ({ receive: (state.permission = answer) }))
  PushNotifications.createChannel.mockReset().mockResolvedValue(undefined)
  PushNotifications.unregister.mockReset().mockResolvedValue(undefined)
  PushNotifications.register.mockReset().mockImplementation(async () => {
    if (registrationError) emit('registrationError', { error: registrationError })
    else emit('registration', { value: TOKEN })
  })
  PushNotifications.addListener.mockReset().mockImplementation(async (name: string, listener: Listener) => {
    listeners.set(name, listener)
    return { remove: async () => (listeners.delete(name), removed.push(name), undefined) }
  })
}
