import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type GroupItem, type RequestItem } from '../../api'
import { useAuth } from '../../auth'
import { Avatar, ConfirmDialog, EmptyState, LoadFailed, Loading, nameOrFallback, otherUserName, Verified } from '../../components'
import { formatDateRangeShort, formatDay, formatTime } from '../../dates'
import { MODE_LABEL } from '../../labels'
import { useRealtime, useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

const MESSAGE_RELOAD_DELAY_MS = 1000

/** The clock time for a message from today, the day for an older one. */
const sentAt = (iso: string) => (formatDay(iso) === formatDay(new Date().toISOString()) ? formatTime(iso) : formatDay(iso))

const CHEVRON = <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>

/** `Heading` is h3 when the matches sit under a "Matches" heading, because Groups come first. */
function MatchCard({ item, Heading = 'h2' }: { item: RequestItem; Heading?: 'h2' | 'h3' }) {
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
        <Heading className="text-[1.0625rem] leading-snug font-bold">{name}{item.otherUser.verified && <Verified />}</Heading>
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
              {sentAt(lastMessage.createdAt)}
            </time>
          )}
          <span className="flex items-center gap-2">
            {item.unreadCount > 0 && (
              <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-badge" />{item.unreadCount} new
              </span>
            )}
            {CHEVRON}
          </span>
        </Link>
      )}
    </article>
  )
}

/** One group: open when I am in it, "Waiting for {host}" with Withdraw while the host has not decided, muted once it ended. */
function GroupRow({ item, onWithdraw }: { item: GroupItem; onWithdraw: () => void }) {
  const { user } = useAuth()
  const { trip, lastMessage } = item
  const title = `${trip.destCity.name} group`
  const waiting = item.myStatus === 'PENDING'
  const gone = lastMessage && (lastMessage.deleted || lastMessage.body === null)
  return (
    <article aria-label={title} className={`relative flex items-center gap-3 border-b border-line py-3 ${item.ended ? 'text-muted' : ''}`}>
      <div aria-hidden="true" className="photo-fallback size-14 shrink-0 rounded-full">
        <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2.2.7 4 2.4 4 5.2" /></svg>
      </div>
      <div className="min-w-0 grow">
        <h3 className="text-[1.0625rem] leading-snug font-bold">{waiting ? title : `${title} · ${item.memberCount} of ${item.maxMembers}`}</h3>
        <p className="text-sm text-muted">{trip.sourceCity.name} → {trip.destCity.name} · {formatDateRangeShort(trip.dateFrom, trip.dateTo)} · {MODE_LABEL[trip.mode]}</p>
        {waiting && <p className="font-medium">Waiting for {nameOrFallback(item.host.name)}</p>}
        {!waiting && !item.ended && item.isHost && item.pendingCount > 0 && <p className="font-semibold text-link">{item.pendingCount} {item.pendingCount === 1 ? 'request' : 'requests'}</p>}
        {!waiting && !item.ended && (
          lastMessage ? (
            <p className={`truncate ${gone ? 'italic text-muted' : item.unreadCount > 0 ? 'font-bold' : ''}`}>
              {gone ? 'Message deleted' : `${lastMessage.senderId === user!.id ? 'You: ' : ''}${lastMessage.body}`}
            </p>
          ) : (
            !(item.isHost && item.pendingCount > 0) && <p className="font-semibold text-link">Say hello</p>
          )
        )}
      </div>
      {waiting ? (
        <button type="button" className="inline-flex min-h-11 shrink-0 items-center px-2 font-bold text-link underline underline-offset-4" onClick={onWithdraw}>Withdraw</button>
      ) : item.ended ? (
        <p className="font-medium text-muted">Ended</p>
      ) : (
        <Link to={`/groups/${item.tripId}`} className="flex shrink-0 flex-col items-end gap-1 text-link after:absolute after:inset-0">
          <span className="sr-only">Open group chat</span>
          {lastMessage && <time dateTime={lastMessage.createdAt} className="text-sm text-muted">{sentAt(lastMessage.createdAt)}</time>}
          <span className="flex items-center gap-2">
            {item.unreadCount > 0 && (
              <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-badge" />{item.unreadCount} new
              </span>
            )}
            {CHEVRON}
          </span>
        </Link>
      )}
    </article>
  )
}

export default function Requests() {
  const { data, error, loading, setData, retry } = useApiData<RequestItem[]>('/requests')
  const { groups, groupsError, reloadGroups } = useRealtime()
  const [withdrawing, setWithdrawing] = useState<GroupItem | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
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
  // The groups themselves reload in the realtime provider, which also hears the group events.
  const showGroups = groups !== null && groups.length > 0

  return (
    <div>
      <h1 ref={heading} tabIndex={-1} className="h1">Chats</h1>
      <div className="mt-4">
        {groupsError && groups === null && (
          <div role="alert" className="mb-4 space-y-2">
            <p className="error">Could not load your groups.</p>
            <button type="button" className="btn-secondary btn-sm" onClick={reloadGroups}>Try again</button>
          </div>
        )}
        {showGroups && (
          <section aria-labelledby="groups-heading" className="mb-4">
            <h2 id="groups-heading" className="text-xl font-bold">Groups</h2>
            <ul>
              {groups.map((item) => <li key={item.tripId}><GroupRow item={item} onWithdraw={() => setWithdrawing(item)} /></li>)}
            </ul>
          </section>
        )}
        {loading && <Loading />}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        {data && data.length === 0 && !showGroups && (groups !== null || groupsError !== null) && (
          <EmptyState title="No matches yet." action={<Link to="/search" className="btn">Find travellers</Link>}>
            <p>Find travellers and like the ones you would travel with.</p>
          </EmptyState>
        )}
        {data && data.length > 0 && (
          <section aria-labelledby={showGroups ? 'matches-heading' : undefined}>
            {showGroups && <h2 id="matches-heading" className="text-xl font-bold">Matches</h2>}
            <ul>
              {data.map((item) => <li key={item.id}><MatchCard item={item} Heading={showGroups ? 'h3' : 'h2'} /></li>)}
            </ul>
          </section>
        )}
      </div>
      {withdrawing && (
        <ConfirmDialog
          title="Withdraw your request?"
          confirmLabel="Yes, withdraw"
          cancelLabel="No, keep it"
          onClose={() => setWithdrawing(null)}
          onConfirm={async () => {
            try {
              await api(`/groups/${withdrawing.tripId}/leave`, { method: 'POST' })
            } catch (error) {
              reloadGroups() // the host may have decided meanwhile, so show the current state
              throw error
            }
            setWithdrawing(null)
            reloadGroups()
            queueMicrotask(() => heading.current?.focus()) // the Withdraw button is gone, so focus must not fall off the page
          }}
        >
          <p>This is final. {nameOrFallback(withdrawing.host.name)} will not be told, and you cannot ask to join this group again.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
