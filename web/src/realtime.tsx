import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { io } from 'socket.io-client'
import { api, BASE_URL, errorMessages, getAccessToken, getRefreshToken, refreshAccessToken, type ChatMessage, type GroupItem, type RequestStatus, type ViewerShare } from './api'
import { useAuth } from './auth'

export type NotificationItem = {
  id: string
  read: boolean
  createdAt: string
  otherUser: { id: string; name: string | null }
} & (
  | { type: 'MATCH' | 'MESSAGE'; requestId: string; tripId: null; trip: null }
  // The other user is the new traveller and `trip` is theirs; `tripId` is mine.
  | { type: 'NEW_TRAVELLER'; requestId: null; tripId: string; trip: { destCity: string; dateFrom: string; dateTo: string } }
)
interface Notifications {
  items: NotificationItem[]
  unreadCount: number
}

/** Events the server pushes on the chat socket (the browser never emits), plus `reconnected`, which this file raises. */
interface ServerEvents {
  /** The socket is back after a drop (not the first connect): anything shown may have missed updates, so reload it. */
  reconnected: undefined
  message: { requestId: string; message: ChatMessage }
  notification: { type: NotificationItem['type']; requestId?: string }
  'request-updated': { requestId: string; status: RequestStatus }
  'group-message': { tripId: string; message: ChatMessage }
  /** A member joined, left or was removed, or the group ended. Carries no profile data: reload the group. */
  'group-updated': { tripId: string }
  /** Someone in this chat or group started sharing live location, or sent a new point. */
  'location-updated': { share: ViewerShare; requestId: string | null; tripId: string | null }
  'location-ended': { shareId: string; requestId: string | null; tripId: string | null }
  /** Someone changed the shared plan of this match or group (exactly one id is set). Carries no item text: reload the plan. */
  'plan-updated': { requestId: string | null; tripId: string | null }
  /** Someone changed the Kharcha (expenses or payments) of this match or group. Carries no amounts: reload it. */
  'kharcha-updated': { requestId: string | null; tripId: string | null }
  /** Someone added or deleted an album photo in this match or group. Carries no photo data: reload the album. */
  'album-updated': { requestId: string | null; tripId: string | null }
}
type Listener = (payload: never) => void

interface Realtime {
  /** True from a dropped or refused connection until the next successful connect. */
  disconnected: boolean
  notifications: Notifications | null
  notificationsError: string[] | null
  reloadNotifications: () => void
  /** My groups and my join requests (GET /groups): the Chats list and the Chats badge share it. Null until loaded. */
  groups: GroupItem[] | null
  groupsError: string[] | null
  reloadGroups: () => void
  subscribe: <E extends keyof ServerEvents>(event: E, listener: (payload: ServerEvents[E]) => void) => () => void
}

// Pauses between refresh attempts when the network or server is down; the last one repeats.
const RETRY_PAUSES_MS = [5_000, 15_000, 60_000]
// A busy group sends many messages; reload the groups once, a second after the last one.
const GROUP_RELOAD_DELAY_MS = 1000

const RealtimeContext = createContext<Realtime | null>(null)

/** One socket per logged-in tab, plus the notification list that the bell and /notifications share. */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id
  const listeners = useRef(new Map<string, Set<Listener>>())
  const [notifications, setNotifications] = useState<Notifications | null>(null)
  const [notificationsError, setNotificationsError] = useState<string[] | null>(null)
  const [groups, setGroups] = useState<GroupItem[] | null>(null)
  const [groupsError, setGroupsError] = useState<string[] | null>(null)
  const [disconnected, setDisconnected] = useState(false)
  const latestLoad = useRef(0)
  const latestGroupsLoad = useRef(0)
  const groupsDebounce = useRef<ReturnType<typeof setTimeout>>(undefined)

  const reloadNotifications = useCallback(() => {
    const load = ++latestLoad.current
    api<Notifications>('/notifications')
      .then((data) => load === latestLoad.current && (setNotifications(data), setNotificationsError(null)))
      .catch((error) => load === latestLoad.current && setNotificationsError(errorMessages(error)))
  }, [])

  const reloadGroups = useCallback(() => {
    const load = ++latestGroupsLoad.current
    api<GroupItem[]>('/groups')
      .then((data) => load === latestGroupsLoad.current && (setGroups(data), setGroupsError(null)))
      .catch((error) => load === latestGroupsLoad.current && setGroupsError(errorMessages(error)))
  }, [])

  const subscribe = useCallback<Realtime['subscribe']>((event, listener) => {
    const set = listeners.current.get(event) ?? new Set()
    listeners.current.set(event, set)
    set.add(listener as Listener)
    return () => void set.delete(listener as Listener)
  }, [])

  // Keyed on the user id, not the user object, so a profile edit does not reconnect.
  useEffect(() => {
    if (!userId) return
    reloadNotifications()
    reloadGroups()
    const loads = latestLoad // plain counters and a timer, not DOM nodes
    const groupLoads = latestGroupsLoad
    const debounce = groupsDebounce
    // The function form of `auth` is read on every connection attempt, so a refreshed token is used on reconnect.
    const socket = io(`${BASE_URL}/chat`, { auth: (send) => send({ token: getAccessToken() }) })
    let stopped = false
    let refreshedSinceConnected = false
    let everConnected = false
    let failedRefreshes = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    for (const event of ['message', 'notification', 'request-updated', 'group-message', 'group-updated', 'location-updated', 'location-ended', 'plan-updated', 'kharcha-updated', 'album-updated'] as const) {
      socket.on(event, (payload: unknown) => {
        if (event === 'notification') reloadNotifications()
        if (event === 'group-updated') reloadGroups()
        if (event === 'group-message') {
          clearTimeout(debounce.current)
          debounce.current = setTimeout(reloadGroups, GROUP_RELOAD_DELAY_MS)
        }
        listeners.current.get(event)?.forEach((listener) => listener(payload as never))
      })
    }
    socket.on('connect', () => {
      refreshedSinceConnected = false
      failedRefreshes = 0
      setDisconnected(false)
      if (everConnected) {
        reloadNotifications()
        reloadGroups()
        listeners.current.get('reconnected')?.forEach((listener) => listener(undefined as never))
      }
      everConnected = true
    })
    socket.on('disconnect', async (reason: string) => {
      setDisconnected(true)
      if (reason !== 'io server disconnect') return // other drops: socket.io reconnects by itself
      // The server kicked us out (e.g. the account was suspended) and socket.io will not retry. Ask once whether the
      // session is still good: if not, `api` ends it (and the effect cleanup closes this socket); if so, connect again.
      await api('/me').catch(() => {})
      if (!stopped && getRefreshToken()) socket.connect()
    })

    async function refreshThenConnect() {
      const result = await refreshAccessToken()
      if (stopped) return
      if (result === 'refreshed') socket.connect()
      else if (result === 'unavailable') retryTimer = setTimeout(refreshThenConnect, RETRY_PAUSES_MS[Math.min(failedRefreshes++, RETRY_PAUSES_MS.length - 1)])
      // 'rejected' and 'suspended' ended the session inside refreshAccessToken.
    }
    // socket.active is false when the server refused the handshake (e.g. the 15-minute token expired); socket.io then
    // does not retry. Network errors leave it true and socket.io reconnects by itself.
    socket.on('connect_error', () => {
      setDisconnected(true)
      if (socket.active || refreshedSinceConnected) return // one refresh per connection, so a bad token cannot loop
      refreshedSinceConnected = true
      refreshThenConnect()
    })

    return () => {
      stopped = true
      clearTimeout(retryTimer)
      clearTimeout(debounce.current)
      socket.disconnect()
      loads.current++ // a late answer belongs to the user who just left
      groupLoads.current++
      setNotifications(null)
      setGroups(null)
      setGroupsError(null)
      setDisconnected(false)
    }
  }, [userId, reloadNotifications, reloadGroups])

  const value = useMemo(
    () => ({ disconnected, notifications, notificationsError, reloadNotifications, groups, groupsError, reloadGroups, subscribe }),
    [disconnected, notifications, notificationsError, reloadNotifications, groups, groupsError, reloadGroups, subscribe],
  )
  return <RealtimeContext value={value}>{children}</RealtimeContext>
}

export function useRealtime() {
  const realtime = useContext(RealtimeContext)
  if (!realtime) throw new Error('useRealtime must be used inside RealtimeProvider')
  return realtime
}

/** Run `handler` for every `event` the server pushes while the component is mounted. */
export function useSocketEvent<E extends keyof ServerEvents>(event: E, handler: (payload: ServerEvents[E]) => void) {
  const { subscribe } = useRealtime()
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => subscribe(event, (payload) => latest.current(payload)), [event, subscribe])
}
