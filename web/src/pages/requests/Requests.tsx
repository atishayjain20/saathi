import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { api, type RequestItem } from '../../api'
import { Card, LoadFailed, otherUserName, UserSummary } from '../../components'
import { formatDateRange } from '../../dates'
import { MODE_LABEL } from '../../labels'
import { useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

const MESSAGE_RELOAD_DELAY_MS = 1000

function MatchCard({ item }: { item: RequestItem }) {
  const { trip } = item
  return (
    <Card title={otherUserName(item.otherUser)}>
      <UserSummary user={item.otherUser} />
      <p className="mt-3 font-medium">{trip.sourceCity.name} → {trip.destCity.name}</p>
      <p>{formatDateRange(trip.dateFrom, trip.dateTo)}, {MODE_LABEL[trip.mode]}</p>
      {item.status === 'CANCELLED' ? (
        <p className="mt-2 font-medium">Cancelled</p>
      ) : (
        <Link to={`/chat/${item.id}`} className="btn mt-3 gap-2">
          Open chat
          {item.unreadCount > 0 && <span className="rounded-full bg-white px-2 text-sm text-teal-900">{item.unreadCount} new</span>}
        </Link>
      )}
    </Card>
  )
}

export default function Requests() {
  const { data, error, loading, setData, retry } = useApiData<RequestItem[]>('/requests')
  // Quiet refresh for live updates: no "Loading…" flash, and a failed refresh keeps what is on screen.
  const reload = () => api<RequestItem[]>('/requests').then(setData, () => {})
  useSocketEvent('request-updated', reload)
  useSocketEvent('notification', (note) => note.type === 'MATCH' && reload())
  useSocketEvent('reconnected', reload)
  // A busy chat sends many messages; reload once, a second after the last one.
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined)
  useSocketEvent('message', () => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(reload, MESSAGE_RELOAD_DELAY_MS)
  })
  useEffect(() => () => clearTimeout(debounce.current), [])

  return (
    <div>
      <h1 className="text-2xl font-bold">Matches</h1>
      <div className="mt-4">
        {loading && <p role="status">Loading…</p>}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        {data && data.length === 0 && (
          <p>No matches yet. <Link to="/search" className="underline">Find travellers</Link> and like the ones you would travel with.</p>
        )}
        {data && data.length > 0 && (
          <ul className="space-y-4">
            {data.map((item) => <li key={item.id}><MatchCard item={item} /></li>)}
          </ul>
        )}
      </div>
    </div>
  )
}
