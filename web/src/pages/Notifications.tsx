import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages } from '../api'
import { ErrorList, LoadFailed, nameOrFallback } from '../components'
import { formatDateTime } from '../dates'
import { useRealtime, type NotificationItem } from '../realtime'

function describe(item: NotificationItem) {
  const name = nameOrFallback(item.otherUser.name)
  switch (item.type) {
    case 'REQUEST_RECEIVED':
      return { text: `${name} sent you a request`, to: '/requests?box=incoming' }
    case 'REQUEST_ACCEPTED':
      return { text: `${name} accepted your request`, to: `/chat/${item.requestId}` }
    case 'MESSAGE':
      return { text: `New message from ${name}`, to: `/chat/${item.requestId}` }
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
        <h1 className="text-2xl font-bold">Notifications</h1>
        {notifications && notifications.unreadCount > 0 && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={markAllRead}>Mark all read</button>
        )}
      </div>
      <div className="mt-4">
        <ErrorList messages={errors} />
        {!notifications && !notificationsError && <p role="status">Loading…</p>}
        {!notifications && notificationsError && <LoadFailed messages={notificationsError} onRetry={reloadNotifications} />}
        {notifications && notifications.items.length === 0 && <p>No notifications yet.</p>}
        {notifications && notifications.items.length > 0 && (
          <ul className="space-y-3">
            {notifications.items.map((item) => {
              const { text, to } = describe(item)
              return (
                <li key={item.id}>
                  <Link to={to} className={`card block hover:bg-stone-50 ${item.read ? '' : 'border-teal-700'}`}>
                    <span className={item.read ? '' : 'font-semibold'}>{text}</span>
                    {!item.read && <span className="ml-2 rounded-full bg-teal-100 px-2 text-sm font-medium text-teal-900">New</span>}
                    <span className="mt-1 block text-sm text-stone-600">{formatDateTime(item.createdAt)}</span>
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
