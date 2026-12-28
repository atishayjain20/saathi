import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { api, type RequestItem } from '../../api'
import { useAuth } from '../../auth'
import { Avatar, EmptyState, LoadFailed, Loading, otherUserName, Verified } from '../../components'
import { formatDateRangeShort, formatDay, formatTime } from '../../dates'
import { MODE_LABEL } from '../../labels'
import { useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

const MESSAGE_RELOAD_DELAY_MS = 1000

function MatchCard({ item }: { item: RequestItem }) {
  const { trip, lastMessage } = item
  const { user } = useAuth()
  const gone = lastMessage && (lastMessage.deleted || lastMessage.body === null)
  const cancelled = item.status === 'CANCELLED'
  const name = otherUserName(item.otherUser)
  return (
    // A flat row: the ::after on the link stretches it over the whole row, so a tap anywhere opens the chat.
    <article aria-label={name} className={`relative flex items-center gap-3 border-b border-line py-3 ${cancelled ? 'text-muted' : ''}`}>
      <Avatar url={item.otherUser.photoUrl} name={name} className="size-14" />
      <div className="min-w-0 grow">
        <h2 className="text-[1.0625rem] leading-snug font-bold">{name}{item.otherUser.verified && <Verified />}</h2>
        <p className="text-sm text-muted">{trip.sourceCity.name} → {trip.destCity.name} · {formatDateRangeShort(trip.dateFrom, trip.dateTo)} · {MODE_LABEL[trip.mode]}</p>
        {!cancelled && item.canReview && <p className="font-semibold text-link">Rate your trip</p>}
        {lastMessage ? (
          <p className={`truncate ${gone ? 'italic text-muted' : item.unreadCount > 0 ? 'font-bold' : ''}`}>
            {gone ? 'Message deleted' : `${lastMessage.senderId === user!.id ? 'You: ' : ''}${lastMessage.body}`}
          </p>
        ) : (
          !cancelled && <p className="font-semibold text-link">Say hello</p>
        )}
      </div>
      {cancelled ? (
        <p className="font-medium text-muted">Cancelled</p>
      ) : (
        <Link to={`/chat/${item.id}`} className="flex shrink-0 flex-col items-end gap-1 text-link after:absolute after:inset-0">
          <span className="sr-only">Open chat</span>
          {lastMessage && (
            <time dateTime={lastMessage.createdAt} className="text-sm text-muted">
              {formatDay(lastMessage.createdAt) === formatDay(new Date().toISOString()) ? formatTime(lastMessage.createdAt) : formatDay(lastMessage.createdAt)}
            </time>
          )}
          <span className="flex items-center gap-2">
            {item.unreadCount > 0 && (
              <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-badge" />{item.unreadCount} new
              </span>
            )}
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
          </span>
        </Link>
      )}
    </article>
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
      <h1 className="h1">Chats</h1>
      <div className="mt-4">
        {loading && <Loading />}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        {data && data.length === 0 && (
          <EmptyState title="No matches yet." action={<Link to="/search" className="btn">Find travellers</Link>}>
            <p>Find travellers and like the ones you would travel with.</p>
          </EmptyState>
        )}
        {data && data.length > 0 && (
          <ul>
            {data.map((item) => <li key={item.id}><MatchCard item={item} /></li>)}
          </ul>
        )}
      </div>
    </div>
  )
}
