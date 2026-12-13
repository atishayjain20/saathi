import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { api, type RequestItem } from '../../api'
import { useAuth } from '../../auth'
import { Card, LoadFailed, otherUserName, UserSummary } from '../../components'
import { formatDateRangeShort, formatDay, formatTime } from '../../dates'
import { MODE_LABEL } from '../../labels'
import { useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

const MESSAGE_RELOAD_DELAY_MS = 1000

function MatchCard({ item }: { item: RequestItem }) {
  const { trip, lastMessage } = item
  const { user } = useAuth()
  const gone = lastMessage && (lastMessage.deleted || lastMessage.body === null)
  return (
    <Card title={otherUserName(item.otherUser)}>
      <div className="relative flex items-center gap-3">
        <div className="min-w-0 grow">
          <UserSummary user={item.otherUser} />
          <p className="mt-2 font-medium">{trip.sourceCity.name} → {trip.destCity.name}</p>
          <p>{formatDateRangeShort(trip.dateFrom, trip.dateTo)} · {MODE_LABEL[trip.mode]}</p>
          {lastMessage && (
            <p className={`mt-1 truncate ${gone ? 'italic text-stone-600' : ''}`}>
              {gone ? 'Message deleted' : `${lastMessage.senderId === user!.id ? 'You: ' : ''}${lastMessage.body}`}
            </p>
          )}
        </div>
        {item.status === 'CANCELLED' ? (
          <p className="font-medium text-stone-700">Cancelled</p>
        ) : (
          // The ::after stretches the link over the whole row, so a tap anywhere opens the chat.
          <Link to={`/chat/${item.id}`} className="flex shrink-0 flex-col items-end gap-1 text-brand-800 after:absolute after:inset-0">
            <span className="sr-only">Open chat</span>
            {lastMessage && (
              <time dateTime={lastMessage.createdAt} className="text-sm text-stone-600">
                {formatDay(lastMessage.createdAt) === formatDay(new Date().toISOString()) ? formatTime(lastMessage.createdAt) : formatDay(lastMessage.createdAt)}
              </time>
            )}
            <span className="flex items-center gap-2">
              {item.unreadCount > 0 && <span className="rounded-full bg-brand-800 px-2 text-sm font-semibold text-white">{item.unreadCount} new</span>}
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
            </span>
          </Link>
        )}
      </div>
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
