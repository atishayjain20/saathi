import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages } from '../api'
import { Avatar, EmptyState, ErrorList, LoadFailed, Loading, nameOrFallback } from '../components'
import { formatDateRangeShort, formatDateTime } from '../dates'
import { useRealtime, type NotificationItem } from '../realtime'

function describe(item: NotificationItem) {
  const name = nameOrFallback(item.otherUser.name)
  switch (item.type) {
    case 'MATCH':
      return { text: `It's a match with ${name}`, to: `/chat/${item.requestId}` }
    case 'MESSAGE':
      return { text: `New message from ${name}`, to: `/chat/${item.requestId}` }
    case 'NEW_TRAVELLER':
      return { text: `${name} is going to ${item.trip.destCity} · ${formatDateRangeShort(item.trip.dateFrom, item.trip.dateTo)}`, to: `/search?trip=${item.tripId}` }
    default:
      // A type added after this build (installed Android apps keep old code): skip it instead of failing the page.
      return null
  }
}

export default function Notifications() {
  const { notifications, notificationsError, reloadNotifications } = useRealtime()
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(reloadNotifications, [reloadNotifications])

  async function markAllRead() {
    setBusy(true)
    setErrors([])
    try {
      await api('/notifications/read-all', { method: 'POST' })
      reloadNotifications()
    } catch (error) {
      setErrors(errorMessages(error))
    }
    setBusy(false)
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="h1">Notifications</h1>
        {notifications && notifications.unreadCount > 0 && (
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={markAllRead}>Mark all read</button>
        )}
      </div>
      <div className="mt-4">
        <ErrorList messages={errors} />
        {!notifications && !notificationsError && <Loading />}
        {!notifications && notificationsError && <LoadFailed messages={notificationsError} onRetry={reloadNotifications} />}
        {notifications && notifications.items.length === 0 && (
          <EmptyState title="No notifications yet.">
            <p>Matches and new messages show up here.</p>
          </EmptyState>
        )}
        {notifications && notifications.items.length > 0 && (
          <ul>
            {notifications.items.map((item) => {
              const shown = describe(item)
              if (!shown) return null
              const { text, to } = shown
              return (
                <li key={item.id}>
                  <Link to={to} className="flex min-h-18 items-center gap-3 border-b border-line py-3 hover:bg-surface-muted">
                    <Avatar url={null} name={item.otherUser.name} className="size-12" />
                    <span className="min-w-0 grow">
                      <span className={`block text-[1.0625rem] leading-snug ${item.read ? '' : 'font-bold'}`}>{text}</span>
                      <span className="block text-sm text-muted">{formatDateTime(item.createdAt)}</span>
                    </span>
                    {/* A dot for sighted readers and the word "unread" for everyone else, so it is not colour alone. */}
                    {!item.read && (
                      <>
                        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-badge" />
                        <span className="sr-only">unread</span>
                      </>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
