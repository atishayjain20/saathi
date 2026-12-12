import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type RequestItem, type RequestStatus } from '../../api'
import { Card, ConfirmDialog, ErrorList, LoadFailed, otherUserName, UserSummary } from '../../components'
import { formatDateRange } from '../../dates'
import { MODE_LABEL, REQUEST_STATUS_LABEL } from '../../labels'
import { useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

type Box = 'incoming' | 'outgoing'
const MESSAGE_RELOAD_DELAY_MS = 1000
const NEW_STATUS = { accept: 'ACCEPTED', decline: 'DECLINED', cancel: 'CANCELLED' } as const

function RequestCard({ item, box, onStatus, onReload }: { item: RequestItem; box: Box; onStatus: (status: RequestStatus) => void; onReload: () => void }) {
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const { trip } = item

  /** Throws on failure. A 409 means the other person acted first, so the list is reloaded to show the real state. */
  async function post(action: keyof typeof NEW_STATUS) {
    try {
      await api(`/requests/${item.id}/${action}`, { method: 'POST' })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) onReload()
      throw error
    }
    onStatus(NEW_STATUS[action])
  }

  async function answer(action: 'accept' | 'decline') {
    setBusy(true)
    setErrors([])
    try {
      await post(action)
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Card title={otherUserName(item.otherUser)}>
      <UserSummary user={item.otherUser} />
      <p className="mt-3 font-medium">{trip.sourceCity.name} → {trip.destCity.name}</p>
      <p>{formatDateRange(trip.dateFrom, trip.dateTo)}, {MODE_LABEL[trip.mode]}</p>
      {item.message && <p className="mt-2 break-words">{item.message}</p>}
      <p className="mt-2 font-medium">{REQUEST_STATUS_LABEL[item.status]}</p>
      <ErrorList messages={errors} />
      {item.status === 'PENDING' && box === 'incoming' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={busy} onClick={() => answer('accept')}>Accept</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => answer('decline')}>Decline</button>
        </div>
      )}
      {item.status === 'PENDING' && box === 'outgoing' && (
        <button type="button" className="btn-secondary mt-3" onClick={() => setConfirmingCancel(true)}>Cancel request</button>
      )}
      {item.status === 'ACCEPTED' && (
        <Link to={`/chat/${item.id}`} className="btn mt-3 gap-2">
          Open chat
          {item.unreadCount > 0 && <span className="rounded-full bg-white px-2 text-sm text-teal-900">{item.unreadCount} new</span>}
        </Link>
      )}
      {confirmingCancel && (
        <ConfirmDialog
          title="Cancel this request?"
          confirmLabel="Yes, cancel request"
          cancelLabel="No, keep it"
          onClose={() => setConfirmingCancel(false)}
          onConfirm={async () => {
            await post('cancel')
            setConfirmingCancel(false)
          }}
        >
          <p>{otherUserName(item.otherUser)} will no longer see your request for {trip.sourceCity.name} → {trip.destCity.name}.</p>
        </ConfirmDialog>
      )}
    </Card>
  )
}

function RequestList({ box }: { box: Box }) {
  const path = `/requests?box=${box}`
  const { data, error, loading, setData, retry } = useApiData<RequestItem[]>(path)
  // Quiet refresh for live updates and 409s: no "Loading…" flash, and a failed refresh keeps what is on screen.
  const reload = () => api<RequestItem[]>(path).then(setData, () => {})
  useSocketEvent('request-updated', reload)
  useSocketEvent('reconnected', reload)
  // A busy chat sends many messages; reload once, a second after the last one.
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined)
  useSocketEvent('message', () => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(reload, MESSAGE_RELOAD_DELAY_MS)
  })
  useEffect(() => () => clearTimeout(debounce.current), [])

  if (loading) return <p role="status">Loading…</p>
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  if (data!.length === 0) return <p>{box === 'incoming' ? 'No incoming requests yet.' : 'You have not sent any requests yet.'}</p>
  return (
    <ul className="space-y-4">
      {data!.map((item) => (
        <li key={item.id}>
          <RequestCard item={item} box={box} onReload={reload} onStatus={(status) => setData(data!.map((r) => (r.id === item.id ? { ...r, status } : r)))} />
        </li>
      ))}
    </ul>
  )
}

export default function Requests() {
  const [params] = useSearchParams()
  const box: Box = params.get('box') === 'outgoing' ? 'outgoing' : 'incoming'
  const tab = (value: Box, label: string) => (
    <Link
      to={`/requests?box=${value}`}
      aria-current={box === value ? 'page' : undefined}
      className={`inline-flex min-h-11 items-center rounded-lg border px-4 font-medium ${box === value ? 'border-teal-800 bg-teal-800 text-white' : 'border-stone-400 bg-white text-stone-900'}`}
    >
      {label}
    </Link>
  )
  return (
    <div>
      <h1 className="text-2xl font-bold">Requests</h1>
      <nav aria-label="Request boxes" className="mt-3 flex gap-2">
        {tab('incoming', 'Incoming')}
        {tab('outgoing', 'Outgoing')}
      </nav>
      <div className="mt-5">
        {/* The key resets the list when the tab changes, so cards of one box never act as the other. */}
        <RequestList key={box} box={box} />
      </div>
    </div>
  )
}
