import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type ChatMessage, type RequestDetail } from '../../api'
import { useAuth } from '../../auth'
import { Avatar, CloseButton, ConfirmDialog, ErrorList, LoadFailed, Loading, Menu, otherUserName, Rating, Verified } from '../../components'
import { formatTripDates, formatDay, formatTime, todayIST } from '../../dates'
import { MODE_LABEL } from '../../labels'
import PushPrompt from '../../PushPrompt'
import ReportDialog from '../../ReportDialog'
import ReviewDialog from './ReviewDialog'
import { useRealtime, useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'
import { shareTripOnWhatsApp } from '../trips/SharedTrip'
import { AlbumPanel } from '../plan/Album'
import { KharchaPanel } from '../plan/Kharcha'
import { ChatTabs, PlanPanel, TabPanel, type Tab } from '../plan/Plan'
import LiveLocationCard from '../../safety/LiveLocationCard'
import LiveShareSheet from '../../safety/LiveShareSheet'
import { shareFor, useLiveShares } from '../../safety/LiveSharesProvider'
import ShareBanner from '../../safety/ShareBanner'
import SosButton from '../../safety/SosButton'

const PAGE_SIZE = 50
const MESSAGE_MAX = 2000
const NEAR_BOTTOM_PX = 40
const STARTERS = ['Which days are you travelling?', 'Train or bus?', "What's your budget?", 'Where are you planning to stay?', 'Want to share a cab from the station?']
const SAFETY_TIP = 'Meet in public places, tell family your plans, never share money or OTPs.'

/** Add messages by id (a newer copy of a known id replaces it) and keep them in time order; equal times keep their order. */
function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
}

/** "Same train 12951 · You B4 · Meera B6", or "Same train 12951 · Same coach B4"; just the train while a coach is not known. */
function coachLine({ number, myCoach, otherCoach }: NonNullable<RequestDetail['sameTrain']>, name: string) {
  const coaches = !myCoach || !otherCoach ? [] : myCoach === otherCoach ? [`Same coach ${myCoach}`] : [`You ${myCoach}`, `${name} ${otherCoach}`]
  return [`Same train ${number}`, ...coaches].join(' · ')
}

export function SafetyTip({ id }: { id: string }) {
  const key = `saathi.safetyTipSeen.${id}`
  const [visible, setVisible] = useState(() => localStorage.getItem(key) !== 'yes')
  if (!visible) return null
  return (
    <div role="note" className="-mx-5 flex shrink-0 items-center gap-2 border-b border-warn-line bg-warn-soft px-5 py-1 text-sm">
      <p className="grow">{SAFETY_TIP}</p>
      <CloseButton label="Close tip" onClick={() => (localStorage.setItem(key, 'yes'), setVisible(false))} />
    </div>
  )
}

/** Asks once, after the trip ends, for a rating. Stays on screen as a thank-you after the rating is sent. */
function ReviewBanner({ request, onChange }: { request: RequestDetail; onChange: (request: RequestDetail) => void }) {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const thanks = useRef<HTMLParagraphElement>(null)
  const name = otherUserName(request.otherUser)

  // The Rate button is gone once saved, so the dialog cannot hand focus back to it; the thank-you takes it.
  useEffect(() => {
    if (saved) thanks.current?.focus()
  }, [saved])

  if (saved) return <p ref={thanks} tabIndex={-1} role="status" className="-mx-5 shrink-0 border-b border-line bg-primary-soft px-5 py-2 text-sm font-medium">Thanks, your rating is saved.</p>
  if (!request.canReview) return null
  return (
    <section aria-label="Rate your trip" className="-mx-5 flex shrink-0 items-center justify-between gap-3 border-b border-line bg-primary-soft px-5 py-1 text-sm">
      <p className="font-medium">How was your trip with {name}?</p>
      <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => setOpen(true)}>Rate</button>
      {open && (
        <ReviewDialog
          requestId={request.id}
          name={name}
          onClose={() => setOpen(false)}
          onSaved={(stars) => {
            setOpen(false)
            setSaved(true)
            onChange({ ...request, canReview: false, myReviewStars: stars ?? request.myReviewStars })
          }}
        />
      )}
    </section>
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
    <section aria-label="Contact details" className="-mx-5 shrink-0 border-b border-line bg-primary-soft px-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <label className="flex min-h-11 items-center gap-2 font-medium">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={request.phoneSharedByMe} disabled={busy} onChange={(e) => setShared(e.target.checked)} aria-describedby="share-hint" />
          Share my phone number
        </label>
        <p id="share-hint" className="sr-only">Only {name} can see it. You can turn this off at any time.</p>
        {request.otherPhone ? (
          <p className="flex flex-wrap items-center gap-x-2">
            <span>{name}'s number: <a className="inline-flex min-h-11 items-center font-medium text-link underline" href={`tel:${request.otherPhone}`}>{request.otherPhone}</a></span>
            <button type="button" className="min-h-11 font-semibold text-link underline" onClick={copy}>Copy number</button>
          </p>
        ) : (
          <p className="pb-2 text-muted sm:pb-0">{name} has not shared their number.</p>
        )}
      </div>
      {copyNote && <p role="status" className="pb-1 text-muted">{copyNote}</p>}
      {request.otherInstagram && (
        <p className="pb-1">
          {name}'s Instagram: <a className="inline-flex min-h-11 items-center font-medium text-link underline" href={`https://www.instagram.com/${request.otherInstagram}/`} target="_blank" rel="noopener noreferrer">@{request.otherInstagram}</a>
        </p>
      )}
      <ErrorList messages={errors} />
    </section>
  )
}

/**
 * The message list and the box under it, shared by a 1:1 chat (`kind` "request", `id` the request) and a group chat
 * (`kind` "group", `id` the trip). A group names the sender above each other person's messages; `senderName` says who.
 */
export function Messages({ kind, id, senderName }: { kind: 'request' | 'group'; id: string; senderName: (senderId: string) => string }) {
  const { user } = useAuth()
  const base = kind === 'group' ? `/groups/${id}` : `/requests/${id}`
  const { reloadNotifications, reloadGroups } = useRealtime()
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
    const page = await api<ChatMessage[]>(`${base}/messages?limit=${PAGE_SIZE}`)
    const first = !loaded.current
    loaded.current = true
    const queued = pending.current // taken now: the updater below runs later, after this is emptied
    pending.current = []
    setMessages((list) => mergeMessages(list ?? [], [...page, ...queued]))
    if (first) setHasEarlier(page.length >= PAGE_SIZE) // a reload later must not bring "Load earlier" back
    setLoadError([])
    // Opening the chat reads its messages on the server, so the bell (or the Chats badge) may drop.
    if (kind === 'group') reloadGroups()
    else reloadNotifications()
  }, [base, kind, reloadNotifications, reloadGroups])

  useEffect(() => {
    loadLatest().catch((error) => setLoadError(errorMessages(error)))
  }, [loadLatest, attempt])

  useSocketEvent('reconnected', () => {
    if (loaded.current) loadLatest().catch(() => {}) // quiet: what is on screen stays if this fails
  })

  // A message that arrives while this chat is open makes a new notification; reloading the latest page reads it on the server.
  useSocketEvent('notification', ({ requestId }) => {
    if (kind === 'request' && requestId === id && loaded.current) loadLatest().catch(() => {})
  })

  function addLive(message: ChatMessage) {
    if (loaded.current) setMessages((list) => mergeMessages(list!, [message]))
    else pending.current.push(message)
    if (message.body !== null && message.senderId !== user!.id) setAnnouncement({ id: message.id, text: `New message from ${senderName(message.senderId)}: ${message.body}` })
  }

  useSocketEvent('message', ({ requestId, message }) => {
    if (kind === 'request' && requestId === id) addLive(message)
  })

  // A group has no notification per message, so reading it on the server is up to this page: load the latest page again.
  useSocketEvent('group-message', ({ tripId, message }) => {
    if (kind !== 'group' || tripId !== id) return
    addLive(message)
    if (message.senderId !== user!.id && loaded.current) loadLatest().catch(() => {})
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
      const page = await api<ChatMessage[]>(`${base}/messages?before=${messages![0].id}&limit=${PAGE_SIZE}`)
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
      const message = await api<ChatMessage>(`${base}/messages`, { method: 'POST', body: { body } })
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
    <section aria-label="Conversation" className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
        {loadError.length > 0 && <LoadFailed messages={loadError} onRetry={() => (messages ? loadEarlier() : setAttempt((n) => n + 1))} />}
        {!messages && loadError.length === 0 && <Loading rows={3} className="h-10 w-3/4" />}
        {hasEarlier && (
          <button type="button" className="mx-auto mb-3 flex min-h-11 items-center font-bold text-link underline underline-offset-4" disabled={loadingEarlier} onClick={loadEarlier}>
            {loadingEarlier ? 'Loading…' : 'Load earlier'}
          </button>
        )}
        {messages && messages.length === 0 && (
          <div className="py-6 text-center">
            <p className="text-muted">No messages yet. Say hello!</p>
          </div>
        )}
        {messages && messages.length > 0 && (
          <ul aria-label="Messages">
            {messages.map((m, i) => {
              const mine = m.senderId === user!.id
              const previous = messages[i - 1]
              const newDay = !previous || formatDay(previous.createdAt) !== formatDay(m.createdAt)
              const deleted = m.deleted || m.body === null
              const bubble = deleted
                ? 'border border-dashed border-line-strong bg-surface-muted text-muted'
                : mine
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-muted text-ink'
              const next = messages[i + 1]
              // The time shows under the last bubble of a run; the others keep it for screen readers.
              const lastOfRun = !next || next.senderId !== m.senderId || formatDay(next.createdAt) !== formatDay(m.createdAt)
              const startOfRun = !previous || previous.senderId !== m.senderId || newDay
              return (
                <li key={m.id} className={i === 0 ? '' : newDay || previous.senderId !== m.senderId ? 'mt-3' : 'mt-1'}>
                  {newDay && <p className="mx-auto mb-2 w-fit rounded-full bg-surface-muted px-3 py-0.5 text-xs font-semibold text-muted">{formatDay(m.createdAt)}</p>}
                  <div className={`w-fit max-w-[80%] rounded-[20px] px-4 py-2 ${mine ? 'ml-auto rounded-br-md' : 'rounded-bl-md'} ${bubble}`}>
                    {kind === 'group' && !mine && startOfRun && <p aria-hidden="true" className="text-xs font-bold text-muted">{senderName(m.senderId)}</p>}
                    <span className="sr-only">{mine ? 'You' : senderName(m.senderId)}: </span>
                    {deleted ? <p className="italic">Message deleted</p> : <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                    <time dateTime={m.createdAt} className={`block text-right text-xs ${lastOfRun ? 'mt-1' : 'sr-only'} ${mine && !deleted ? 'text-on-primary' : 'text-muted'}`}>{formatTime(m.createdAt)}</time>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {/* Only new messages from the other person are announced; the list itself is not live, so loading older ones stays quiet. */}
      <div aria-live="polite" className="sr-only">{announcement && <p key={announcement.id}>{announcement.text}</p>}</div>

      <form onSubmit={send} className="-mx-5 shrink-0 border-t border-line bg-surface px-5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <ErrorList messages={sendErrors} />
        {/* Until I have said something. With earlier pages unloaded, my old messages may be among them, so stay hidden.
            Hidden while typing too, so a tap never replaces the person's own words. */}
        {messages && !hasEarlier && !draft && !messages.some((m) => m.senderId === user!.id) && (
          <div role="group" aria-label="Suggested questions" className="-mx-5 mb-2 flex gap-2 overflow-x-auto px-5">
            {/* A tap fills the message box; the person still chooses to send. */}
            {STARTERS.map((text) => (
              <button key={text} type="button" className="chip min-h-11 shrink-0 px-4 hover:bg-primary-soft" onClick={() => (setDraft(text), box.current?.focus())}>{text}</button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <label htmlFor="chat-message" className="sr-only">Message</label>
          <textarea
            id="chat-message"
            ref={box}
            className="field max-h-32 min-h-12 resize-none rounded-3xl px-4 field-sizing-content"
            rows={1}
            placeholder="Message"
            aria-describedby="chat-hint"
            maxLength={MESSAGE_MAX}
            value={draft}
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <p id="chat-hint" className="sr-only">Enter sends. Shift+Enter starts a new line.</p>
          <button type="submit" aria-label="Send" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary motion-safe:active:scale-95 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted" disabled={sending || !draft.trim()}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" /></svg>
          </button>
        </div>
      </form>
    </section>
  )
}

function ChatView({ request, onChange }: { request: RequestDetail; onChange: (request: RequestDetail) => void }) {
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<'cancel' | 'block' | 'report' | 'share' | null>(null)
  const [shareErrors, setShareErrors] = useState<string[]>([])
  const [tab, setTab] = useState<Tab>('chat')
  const { user } = useAuth()
  const { otherUser, trip } = request
  const name = otherUserName(otherUser)
  const { disconnected } = useRealtime()
  const live = useLiveShares()
  const target = { audience: 'MATCH', requestId: request.id, label: name } as const
  const shareTrip = () => {
    setShareErrors([])
    shareTripOnWhatsApp(trip).catch((error) => setShareErrors(errorMessages(error)))
  }
  const items = [
    ...(request.status === 'ACCEPTED' && live.enabled && !shareFor(live.shares, target) ? [{ label: 'Share live location', onSelect: () => setDialog('share') }] : []),
    ...(request.status === 'ACCEPTED' && trip.dateTo.slice(0, 10) >= todayIST() ? [{ label: 'Share trip on WhatsApp', onSelect: shareTrip }] : []),
    ...(request.status === 'ACCEPTED' ? [{ label: 'Cancel trip plan', onSelect: () => setDialog('cancel') }] : []),
    { label: 'Block', onSelect: () => setDialog('block') },
    { label: 'Report', onSelect: () => setDialog('report') },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="-mx-5 shrink-0 border-b border-line bg-surface px-5 pb-2 pt-1">
        <div className="flex items-center gap-2">
          <Link to="/requests" aria-label="Back to Chats" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-link hover:bg-primary-soft">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </Link>
          <Avatar url={otherUser.photoUrl} name={name} className="size-10" />
          <div className="min-w-0 grow">
            <h1 className="text-[1.0625rem] leading-tight font-bold">{name}{otherUser.verified && <Verified />}</h1>
            <Rating rating={otherUser.rating} className="text-sm text-muted" />
          </div>
          <SosButton className="md:hidden" />
          <Menu items={items} />
        </div>
        <p className="pl-1 text-sm text-muted">{trip.sourceCity.name} → {trip.destCity.name} · {formatTripDates(trip)} · {MODE_LABEL[trip.mode]}</p>
        {request.sameTrain && <p className="pl-1 text-sm font-semibold">{coachLine(request.sameTrain, name)}</p>}
      </div>
      <ErrorList messages={shareErrors} />
      {disconnected && <p role="status" className="-mx-5 shrink-0 bg-surface-muted px-5 py-1 text-center text-sm font-medium text-muted">Reconnecting…</p>}
      <SafetyTip id={request.id} />
      {request.status === 'ACCEPTED' && (
        <>
          <ShareBanner className="-mx-5" match={(share) => share.requestId === request.id} />
          <LiveLocationCard scope={{ requestId: request.id }} nameOf={() => name} />
        </>
      )}
      {/* A cancelled match keeps its plan, read-only, so the tabs stay. */}
      <ChatTabs tab={tab} onTab={setTab} />
      <TabPanel tab={tab}>
        {tab === 'album' ? (
          <AlbumPanel kind="request" id={request.id} />
        ) : tab === 'kharcha' ? (
          <KharchaPanel kind="request" id={request.id} />
        ) : tab === 'plan' ? (
          <PlanPanel kind="request" id={request.id} people={[{ id: user!.id, name: user!.name ?? 'You' }, { id: otherUser.id, name }]} trip={trip} />
        ) : request.status === 'ACCEPTED' ? (
          <>
            <ReviewBanner request={request} onChange={onChange} />
            <PushPrompt question={`Get notified when ${name} replies?`} className="-mx-5 shrink-0 border-b border-line px-5 pt-2" />
            <PhoneSharing request={request} onChange={onChange} />
            <Messages kind="request" id={request.id} senderName={() => name} />
          </>
        ) : (
          <p className="mt-4 rounded-2xl bg-surface-muted p-4 text-center font-medium">This chat is closed.</p>
        )}
      </TabPanel>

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
          <p>The chat with {name} will close for both of you.</p>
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
          <p>You and {name} will not see each other's trips or messages. You can unblock in Settings.</p>
        </ConfirmDialog>
      )}
      {dialog === 'report' && <ReportDialog userId={otherUser.id} name={name} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <LiveShareSheet target={target} onClose={() => setDialog(null)} />}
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

  if (loading) return <Loading rows={3} />
  if (errorStatus === 404 || errorStatus === 403) {
    return (
      <div>
        <p role="alert" className="rounded-2xl bg-surface-muted p-4 font-medium">This chat is no longer available.</p>
        <Link to="/requests" className="mt-3 inline-flex min-h-11 items-center font-medium text-link underline">Back to Chats</Link>
      </div>
    )
  }
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return <ChatView request={data!} onChange={setData} />
}
