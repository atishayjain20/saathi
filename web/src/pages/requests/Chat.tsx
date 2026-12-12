import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type ChatMessage, type RequestDetail } from '../../api'
import { useAuth } from '../../auth'
import { ConfirmDialog, ErrorList, LoadFailed, Menu, otherUserName, UserSummary } from '../../components'
import { formatDateRange, formatDateTime } from '../../dates'
import { MODE_LABEL } from '../../labels'
import ReportDialog from '../../ReportDialog'
import { useRealtime, useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'

const PAGE_SIZE = 50
const MESSAGE_MAX = 2000
const NEAR_BOTTOM_PX = 40
const SAFETY_TIP = 'Meet in public places, tell family your plans, never share money or OTPs.'

/** Add messages by id (a newer copy of a known id replaces it) and keep them in time order; equal times keep their order. */
function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
}

function SafetyTip({ requestId }: { requestId: string }) {
  const key = `saathi.safetyTipSeen.${requestId}`
  const [visible, setVisible] = useState(() => localStorage.getItem(key) !== 'yes')
  if (!visible) return null
  return (
    <div role="note" className="card mb-4 border-amber-400 bg-amber-50">
      <p>{SAFETY_TIP}</p>
      <button type="button" className="btn-secondary mt-2" onClick={() => (localStorage.setItem(key, 'yes'), setVisible(false))}>Got it</button>
    </div>
  )
}

function PhoneSharing({ request, onChange }: { request: RequestDetail; onChange: (request: RequestDetail) => void }) {
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [copyNote, setCopyNote] = useState('')
  const name = otherUserName(request.otherUser)

  async function setShared(share: boolean) {
    setBusy(true)
    setErrors([])
    onChange({ ...request, phoneSharedByMe: share }) // show the new state at once; put it back if the server refuses
    try {
      await api(`/requests/${request.id}/share-phone`, { method: 'POST', body: { share } })
    } catch (error) {
      onChange(request)
      setErrors(errorMessages(error))
    }
    setBusy(false)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(request.otherPhone!)
      setCopyNote('Copied')
    } catch {
      setCopyNote('Could not copy. Select the number and copy it by hand.')
    }
  }

  return (
    <section aria-label="Phone numbers" className="card mt-4 space-y-3">
      <div>
        <label className="flex min-h-11 items-center gap-3 font-medium">
          <input type="checkbox" className="size-6 shrink-0 accent-teal-700" checked={request.phoneSharedByMe} disabled={busy} onChange={(e) => setShared(e.target.checked)} aria-describedby="share-hint" />
          Share my phone number
        </label>
        <p id="share-hint" className="hint">Only {name} can see it. You can turn this off at any time.</p>
      </div>
      <ErrorList messages={errors} />
      {request.otherPhone ? (
        <div>
          <p>{name}'s number: <a className="inline-flex min-h-11 items-center font-medium text-teal-800 underline" href={`tel:${request.otherPhone}`}>{request.otherPhone}</a></p>
          <button type="button" className="btn-secondary mt-2" onClick={copy}>Copy number</button>
          {copyNote && <p role="status" className="hint">{copyNote}</p>}
        </div>
      ) : (
        <p>{name} has not shared their number.</p>
      )}
    </section>
  )
}

function Messages({ request }: { request: RequestDetail }) {
  const { user } = useAuth()
  const { id } = request
  const otherName = otherUserName(request.otherUser)
  const { reloadNotifications } = useRealtime()
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [loadError, setLoadError] = useState<string[]>([])
  const [attempt, setAttempt] = useState(0)
  const [hasEarlier, setHasEarlier] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendErrors, setSendErrors] = useState<string[]>([])
  const [announcement, setAnnouncement] = useState<{ id: string; text: string } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const stickToBottom = useRef(true) // scroll to new messages only if the reader is already at the bottom
  const heightBeforePrepend = useRef(0)
  const wasSending = useRef(false)
  const loaded = useRef(false)
  const pending = useRef<ChatMessage[]>([]) // live messages that arrived before the first page

  const loadLatest = useCallback(async () => {
    const page = await api<ChatMessage[]>(`/requests/${id}/messages?limit=${PAGE_SIZE}`)
    const first = !loaded.current
    loaded.current = true
    const queued = pending.current // taken now: the updater below runs later, after this is emptied
    pending.current = []
    setMessages((list) => mergeMessages(list ?? [], [...page, ...queued]))
    if (first) setHasEarlier(page.length >= PAGE_SIZE) // a reload later must not bring "Load earlier" back
    setLoadError([])
    reloadNotifications() // opening the chat reads its messages on the server, so the bell may drop
  }, [id, reloadNotifications])

  useEffect(() => {
    loadLatest().catch((error) => setLoadError(errorMessages(error)))
  }, [loadLatest, attempt])

  useSocketEvent('reconnected', () => {
    if (loaded.current) loadLatest().catch(() => {}) // quiet: what is on screen stays if this fails
  })

  useSocketEvent('message', ({ requestId, message }) => {
    if (requestId !== id) return
    if (loaded.current) setMessages((list) => mergeMessages(list!, [message]))
    else pending.current.push(message)
    if (message.body !== null && message.senderId !== user!.id) setAnnouncement({ id: message.id, text: `New message from ${otherName}: ${message.body}` })
  })

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (heightBeforePrepend.current) {
      el.scrollTop += el.scrollHeight - heightBeforePrepend.current // keep the reader's place after older messages are added above
      heightBeforePrepend.current = 0
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages])

  // A disabled textarea drops focus; give it back once sending is done.
  useEffect(() => {
    if (wasSending.current && !sending) box.current?.focus()
    wasSending.current = sending
  }, [sending])

  async function loadEarlier() {
    setLoadingEarlier(true)
    setLoadError([])
    try {
      const page = await api<ChatMessage[]>(`/requests/${id}/messages?before=${messages![0].id}&limit=${PAGE_SIZE}`)
      heightBeforePrepend.current = scroller.current!.scrollHeight
      setMessages((list) => [...page, ...list!])
      setHasEarlier(page.length >= PAGE_SIZE)
    } catch (error) {
      setLoadError(errorMessages(error))
    }
    setLoadingEarlier(false)
  }

  async function send(event?: FormEvent) {
    event?.preventDefault()
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    setSendErrors([])
    try {
      const message = await api<ChatMessage>(`/requests/${id}/messages`, { method: 'POST', body: { body } })
      stickToBottom.current = true
      setMessages((list) => mergeMessages(list ?? [], [message]))
      setDraft('')
    } catch (error) {
      setSendErrors(errorMessages(error))
    }
    setSending(false)
  }

  function onKeyDown(event: KeyboardEvent) {
    // isComposing: Enter confirms a word in phone keyboards for Indian languages and must not send.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }

  function onScroll() {
    const el = scroller.current!
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }

  return (
    <section aria-label="Conversation">
      <div ref={scroller} onScroll={onScroll} className="max-h-[50dvh] min-h-40 overflow-y-auto rounded-xl border border-stone-200 bg-white p-3">
        {loadError.length > 0 && <LoadFailed messages={loadError} onRetry={() => (messages ? loadEarlier() : setAttempt((n) => n + 1))} />}
        {!messages && loadError.length === 0 && <p role="status">Loading…</p>}
        {hasEarlier && (
          <button type="button" className="btn-secondary mb-3 w-full" disabled={loadingEarlier} onClick={loadEarlier}>
            {loadingEarlier ? 'Loading…' : 'Load earlier'}
          </button>
        )}
        {messages && messages.length === 0 && <p>No messages yet. Say hello!</p>}
        {messages && messages.length > 0 && (
          <ul aria-label="Messages" className="space-y-2">
            {messages.map((m) => {
              const mine = m.senderId === user!.id
              return (
                <li key={m.id} className={`max-w-[85%] rounded-xl px-3 py-2 ${mine ? 'ml-auto bg-teal-100' : 'bg-stone-100'}`}>
                  <p className="text-sm font-medium">{mine ? 'You' : otherName}</p>
                  {m.deleted || m.body === null ? (
                    <p className="italic text-stone-600">Message deleted</p>
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  )}
                  <p className="text-xs text-stone-600">{formatDateTime(m.createdAt)}</p>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {/* Only new messages from the other person are announced; the list itself is not live, so loading older ones stays quiet. */}
      <div aria-live="polite" className="sr-only">{announcement && <p key={announcement.id}>{announcement.text}</p>}</div>

      <form onSubmit={send} className="mt-3 space-y-2">
        <label htmlFor="chat-message" className="label">Message</label>
        <textarea
          id="chat-message"
          ref={box}
          className="field"
          rows={2}
          maxLength={MESSAGE_MAX}
          value={draft}
          disabled={sending}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <p className="hint">Enter sends. Shift+Enter starts a new line.</p>
        <ErrorList messages={sendErrors} />
        <button type="submit" className="btn w-full" disabled={sending || !draft.trim()}>Send</button>
      </form>
    </section>
  )
}

function ChatView({ request, onChange }: { request: RequestDetail; onChange: (request: RequestDetail) => void }) {
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<'cancel' | 'block' | 'report' | null>(null)
  const { otherUser, trip } = request
  const name = otherUserName(otherUser)
  const { disconnected } = useRealtime()
  const items = [
    ...(request.status === 'ACCEPTED' ? [{ label: 'Cancel trip plan', onSelect: () => setDialog('cancel') }] : []),
    { label: 'Block', onSelect: () => setDialog('block') },
    { label: 'Report', onSelect: () => setDialog('report') },
  ]

  return (
    <div>
      <Link to="/requests" className="inline-flex min-h-11 items-center font-medium text-teal-800 underline-offset-4 hover:underline">← Requests</Link>
      <div className="mb-4 flex items-start justify-between gap-2">
        <UserSummary user={otherUser} heading="h1" />
        <Menu items={items} />
      </div>
      <p className="mb-4 font-medium">
        {trip.sourceCity.name} → {trip.destCity.name}
        <span className="block font-normal">{formatDateRange(trip.dateFrom, trip.dateTo)}, {MODE_LABEL[trip.mode]}</span>
      </p>
      {disconnected && <p role="status" className="mb-4 font-medium text-stone-700">Reconnecting…</p>}
      <SafetyTip requestId={request.id} />
      {request.status === 'ACCEPTED' ? (
        <>
          {/* Messages first: on a phone the conversation must be on screen without scrolling past the phone card. */}
          <Messages request={request} />
          <PhoneSharing request={request} onChange={onChange} />
        </>
      ) : (
        <p className="card">{request.status === 'PENDING' ? 'Chat opens after the request is accepted.' : 'This chat is closed.'}</p>
      )}

      {dialog === 'cancel' && (
        <ConfirmDialog
          title="Cancel this trip plan?"
          confirmLabel="Yes, cancel plan"
          cancelLabel="No, keep it"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api(`/requests/${request.id}/cancel`, { method: 'POST' })
            navigate('/requests')
          }}
        >
          <p>The chat with {name} will close. You can send a new request later.</p>
        </ConfirmDialog>
      )}
      {dialog === 'block' && (
        <ConfirmDialog
          title={`Block ${name}?`}
          confirmLabel="Yes, block"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api('/blocks', { method: 'POST', body: { userId: otherUser.id } })
            navigate('/requests')
          }}
        >
          <p>You and {name} will not see each other's trips, requests or messages. You can unblock in Settings.</p>
        </ConfirmDialog>
      )}
      {dialog === 'report' && <ReportDialog userId={otherUser.id} name={name} onClose={() => setDialog(null)} />}
    </div>
  )
}

export default function Chat() {
  const { requestId } = useParams()
  const path = `/requests/${requestId}`
  const { data, error, errorStatus, loading, setData, retry } = useApiData<RequestDetail>(path)
  // 404/403: the request is no longer ours to see (the other person blocked or deleted us), so show the chat as closed.
  // Any other failure, or no request on screen yet, keeps the current screen.
  const reload = () =>
    api<RequestDetail>(path).then(setData, (e) => {
      if (data && e instanceof ApiError && (e.status === 404 || e.status === 403)) setData({ ...data, status: 'CANCELLED' })
    })
  // Also fires when the other person starts or stops sharing their number.
  useSocketEvent('request-updated', (update) => update.requestId === requestId && reload())
  useSocketEvent('reconnected', reload)

  if (loading) return <p role="status">Loading…</p>
  if (errorStatus === 404 || errorStatus === 403) {
    return (
      <div>
        <p role="alert" className="card">This chat is no longer available.</p>
        <Link to="/requests" className="mt-3 inline-flex min-h-11 items-center font-medium text-teal-800 underline">← Requests</Link>
      </div>
    )
  }
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return <ChatView request={data!} onChange={setData} />
}
