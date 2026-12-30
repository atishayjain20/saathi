import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, errorMessages, type GroupDetail } from '../../api'
import { useAuth } from '../../auth'
import { Avatar, ConfirmDialog, Dialog, ErrorList, LoadFailed, Loading, Menu, otherUserName, nameOrFallback, Rating, Verified } from '../../components'
import { formatTripDates } from '../../dates'
import { GENDER_LABEL, isGroupFull, MODE_LABEL } from '../../labels'
import PushPrompt from '../../PushPrompt'
import ReportDialog from '../../ReportDialog'
import { useRealtime, useSocketEvent } from '../../realtime'
import { useApiData } from '../../useApiData'
import { AlbumPanel } from '../plan/Album'
import { KharchaPanel } from '../plan/Kharcha'
import { ChatTabs, PlanPanel, TabPanel, type Tab } from '../plan/Plan'
import { Messages, SafetyTip } from '../requests/Chat'
import { TravellerDetails } from '../trips/SwipeCard'
import LiveLocationCard from '../../safety/LiveLocationCard'
import LiveShareSheet from '../../safety/LiveShareSheet'
import { shareFor, useLiveShares } from '../../safety/LiveSharesProvider'
import ShareBanner from '../../safety/ShareBanner'
import SosButton from '../../safety/SosButton'

type Member = GroupDetail['members'][number]
type Reload = () => Promise<void>

/** The host reads each requester's card profile here and decides. */
function RequestsDialog({ group, reload, onClose }: { group: GroupDetail; reload: Reload; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const list = useRef<HTMLUListElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const waiting = useRef(group.pending.length)
  const full = isGroupFull(group)

  // A decided request leaves the list: focus moves to the next one, or to Close when none is left.
  useLayoutEffect(() => {
    if (group.pending.length < waiting.current) (list.current?.querySelector<HTMLElement>('[data-request]') ?? closeButton.current)?.focus()
    waiting.current = group.pending.length
  }, [group.pending.length])

  async function decide(userId: string, verb: 'approve' | 'decline') {
    setBusy(userId)
    setErrors([])
    try {
      await api(`/groups/${group.tripId}/requests/${userId}/${verb}`, { method: 'POST' })
      await reload()
    } catch (error) {
      setErrors(errorMessages(error))
      // The request is gone or the group changed since the page loaded: show what is true now.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) await reload()
    }
    setBusy(null)
  }

  return (
    <Dialog title="Join requests" onClose={onClose}>
      <p className="text-sm text-muted">Declining is final: the person cannot ask to join this group again.</p>
      {full && <p role="status" className="mt-2 rounded-2xl bg-warn-soft p-3 text-sm font-medium">The group is full, so you cannot approve anyone right now.</p>}
      {/* Above the list, not on a row: after a 409 the page reloads and the request is gone, but the reason must stay. */}
      <ErrorList messages={errors} />
      {group.pending.length === 0 ? (
        <p className="mt-3">No requests are waiting.</p>
      ) : (
        <ul ref={list} className="mt-2">
          {group.pending.map(({ user }) => {
            const name = nameOrFallback(user.name)
            return (
              <li key={user.id} aria-label={name} data-request tabIndex={-1} className="border-b border-line py-4 last:border-b-0">
                <div className="flex gap-3">
                  <Avatar url={user.photoUrl} name={user.name} className="size-16" />
                  <div className="min-w-0 grow">
                    <h3 className="text-[1.0625rem] leading-snug font-bold">{name}{user.verified && <Verified />}<Rating rating={user.rating} className="ml-2 align-middle text-sm" /></h3>
                    <p className="text-sm text-muted">{user.age}, {GENDER_LABEL[user.gender]}{user.homeCity && <>, {user.homeCity.name}, {user.homeCity.state}</>}</p>
                    {user.languages.length > 0 && <p className="text-sm text-muted">Speaks {user.languages.join(', ')}</p>}
                    <div className="text-sm"><TravellerDetails owner={user} /></div>
                    {user.bio && <p className="break-words text-sm">{user.bio}</p>}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" aria-label={`Approve ${name}`} className="btn btn-sm" disabled={busy !== null || full} onClick={() => decide(user.id, 'approve')}>Approve</button>
                  <button type="button" aria-label={`Decline ${name}`} className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => decide(user.id, 'decline')}>Decline</button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <button ref={closeButton} type="button" className="btn-secondary mt-3 w-full" onClick={onClose}>Close</button>
    </Dialog>
  )
}

type MemberAction = 'report' | 'block' | 'remove'

function MembersDialog({ group, myId, onAction, onClose }: { group: GroupDetail; myId: string; onAction: (kind: MemberAction, member: Member) => void; onClose: () => void }) {
  const row = 'inline-flex min-h-11 min-w-11 items-center justify-center font-bold text-link underline underline-offset-4'
  return (
    <Dialog title="Members" onClose={onClose}>
      <ul>
        {group.members.map((member) => {
          const name = otherUserName(member)
          return (
            <li key={member.id} className="border-b border-line py-3 last:border-b-0">
              <div className="flex items-center gap-3">
                <Avatar url={member.photoUrl} name={name} className="size-12" />
                <div className="min-w-0">
                  <p className="font-bold">{name}{member.verified && <Verified />}<Rating rating={member.rating} className="ml-2 align-middle text-sm" /></p>
                  <p className="text-sm text-muted">{member.age !== null && member.gender !== null && `${member.age}, ${GENDER_LABEL[member.gender]}`}{member.isHost && `${member.age !== null ? ' · ' : ''}Host`}</p>
                </div>
              </div>
              {member.id !== myId && (
                <div className="flex flex-wrap gap-x-4">
                  <button type="button" aria-label={`Report ${name}`} className={row} onClick={() => onAction('report', member)}>Report</button>
                  <button type="button" aria-label={`Block ${name}`} className={row} onClick={() => onAction('block', member)}>Block</button>
                  {group.isHost && <button type="button" aria-label={`Remove ${name}`} className={row} onClick={() => onAction('remove', member)}>Remove</button>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <button type="button" className="btn-secondary mt-3 w-full" onClick={onClose}>Close</button>
    </Dialog>
  )
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function GroupView({ group, reload }: { group: GroupDetail; reload: Reload }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { disconnected, reloadGroups } = useRealtime()
  const [dialog, setDialog] = useState<'members' | 'requests' | 'leave' | 'close' | 'share' | { kind: MemberAction; member: Member } | null>(null)
  const [tab, setTab] = useState<Tab>('chat')
  const live = useLiveShares()
  const membersButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const { trip } = group
  const names = new Map(group.members.map((member) => [member.id, otherUserName(member)]))
  const senderName = (senderId: string) => names.get(senderId) ?? 'Former member'
  const target = { audience: 'GROUP', tripId: group.tripId, label: `the ${trip.destCity.name} group` } as const
  const menu = group.ended
    ? []
    : [
        ...(live.enabled && !shareFor(live.shares, target) ? [{ label: 'Share live location', onSelect: () => setDialog('share') }] : []),
        group.isHost ? { label: 'Close trip and end group', onSelect: () => setDialog('close') } : { label: 'Leave group', onSelect: () => setDialog('leave') },
      ]
  const done = () => (setDialog(null), reloadGroups())

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="-mx-5 shrink-0 border-b border-line bg-surface px-5 pb-2 pt-1">
        <div className="flex items-center gap-2">
          <Link to="/requests" aria-label="Back to Chats" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-link hover:bg-primary-soft">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </Link>
          <div className="min-w-0 grow">
            <h1 ref={heading} tabIndex={-1} className="text-[1.0625rem] leading-tight font-bold">{trip.destCity.name} group</h1>
            <p className="text-sm text-muted">{trip.sourceCity.name} → {trip.destCity.name} · {formatTripDates(trip)} · {MODE_LABEL[trip.mode]}</p>
          </div>
          <SosButton className="md:hidden" />
          {menu.length > 0 && <Menu items={menu} />}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 pl-1">
          <button ref={membersButton} type="button" aria-label={`Members, ${group.memberCount} of ${group.maxMembers}`} className="inline-flex min-h-11 items-center gap-2 rounded-full pr-2 font-semibold hover:bg-primary-soft" onClick={() => setDialog('members')}>
            <span className="flex -space-x-2">
              {group.members.slice(0, 4).map((member) => <Avatar key={member.id} url={member.photoUrl} name={otherUserName(member)} className="size-8 ring-2 ring-surface" />)}
            </span>
            <span className="text-sm">{group.memberCount} of {group.maxMembers}</span>
          </button>
          {group.isHost && !group.ended && group.pending.length > 0 && (
            <button type="button" className="inline-flex min-h-11 items-center font-bold text-link underline underline-offset-4" onClick={() => setDialog('requests')}>{plural(group.pending.length, 'join request')}</button>
          )}
        </div>
      </div>
      {disconnected && <p role="status" className="-mx-5 shrink-0 bg-surface-muted px-5 py-1 text-center text-sm font-medium text-muted">Reconnecting…</p>}
      {!group.ended && (
        <>
          <ShareBanner className="-mx-5" match={(share) => share.tripId === group.tripId} />
          <LiveLocationCard scope={{ tripId: group.tripId }} nameOf={(ownerId) => names.get(ownerId) ?? 'A member'} />
          <SafetyTip id={group.tripId} />
        </>
      )}
      {/* An ended group keeps its plan, read-only, so the tabs stay. */}
      <ChatTabs tab={tab} onTab={setTab} />
      <TabPanel tab={tab}>
        {tab === 'album' ? (
          <AlbumPanel kind="group" id={group.tripId} />
        ) : tab === 'kharcha' ? (
          <KharchaPanel kind="group" id={group.tripId} />
        ) : tab === 'plan' ? (
          <PlanPanel kind="group" id={group.tripId} people={group.members.map((member) => ({ id: member.id, name: otherUserName(member) }))} trip={trip} />
        ) : group.ended ? (
          <p role="status" className="mt-4 rounded-2xl bg-surface-muted p-4 text-center font-medium">This group has ended.</p>
        ) : (
          <>
            <PushPrompt question="Get notified about new group messages?" className="-mx-5 shrink-0 border-b border-line px-5 pt-2" />
            <Messages kind="group" id={group.tripId} senderName={senderName} />
          </>
        )}
      </TabPanel>

      {dialog === 'share' && <LiveShareSheet target={target} onClose={() => setDialog(null)} />}
      {dialog === 'members' && (
        <MembersDialog
          group={group}
          myId={user!.id}
          onAction={(kind, member) => {
            membersButton.current?.focus() // so the next dialog hands focus back to this button
            setDialog({ kind, member })
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'requests' && (
        <RequestsDialog
          group={group}
          reload={reload}
          onClose={() => {
            setDialog(null)
            if (group.pending.length === 0) queueMicrotask(() => heading.current?.focus()) // the button that opened this is gone
          }}
        />
      )}
      {dialog === 'leave' && (
        <ConfirmDialog
          title="Leave this group?"
          confirmLabel="Yes, leave group"
          cancelLabel="No, stay"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api(`/groups/${group.tripId}/leave`, { method: 'POST' })
            reloadGroups()
            navigate('/requests')
          }}
        >
          <p>This is final. You will lose access to the group chat and cannot ask to join this group again.</p>
        </ConfirmDialog>
      )}
      {dialog === 'close' && (
        <ConfirmDialog
          title="Close the trip and end the group?"
          confirmLabel="Yes, close trip"
          cancelLabel="No, keep it"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api(`/trips/${group.tripId}/close`, { method: 'POST' })
            done()
            await reload()
          }}
        >
          <p>This ends the group chat for everyone, and nobody can open it again. Join requests still waiting are declined. You cannot undo this.</p>
        </ConfirmDialog>
      )}
      {typeof dialog === 'object' && dialog?.kind === 'report' && <ReportDialog userId={dialog.member.id} name={otherUserName(dialog.member)} onClose={() => setDialog(null)} />}
      {typeof dialog === 'object' && dialog?.kind === 'block' && (
        <ConfirmDialog
          title={`Block ${otherUserName(dialog.member)}?`}
          confirmLabel="Yes, block"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api('/blocks', { method: 'POST', body: { userId: dialog.member.id } })
            done()
            await reload()
          }}
        >
          <p>You and {otherUserName(dialog.member)} will not see each other's messages. You can unblock in Settings.</p>
        </ConfirmDialog>
      )}
      {typeof dialog === 'object' && dialog?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${otherUserName(dialog.member)}?`}
          confirmLabel="Yes, remove"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api(`/groups/${group.tripId}/members/${dialog.member.id}/remove`, { method: 'POST' })
            done()
            await reload()
          }}
        >
          <p>This is final. {otherUserName(dialog.member)} will lose access to the group chat and cannot ask to join this group again.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export default function GroupChat() {
  const { tripId } = useParams()
  const path = `/groups/${tripId}`
  const { data, error, errorStatus, loading, setData, retry } = useApiData<GroupDetail>(path)
  const [goneFrom, setGoneFrom] = useState<string | null>(null) // the trip id this person turned out not to be in
  // Quiet refresh: what is on screen stays if it fails. A 404 means I am no longer a member (left, removed, blocked or banned).
  const reload = () => api<GroupDetail>(path).then(setData, (e) => void (e instanceof ApiError && e.status === 404 && setGoneFrom(tripId ?? null)))
  useSocketEvent('group-updated', (update) => update.tripId === tripId && void reload())
  useSocketEvent('reconnected', () => void reload())

  if (loading) return <Loading rows={3} />
  if (goneFrom === tripId || errorStatus === 404) {
    return (
      <div>
        <p role="alert" className="rounded-2xl bg-surface-muted p-4 font-medium">You are no longer in this group.</p>
        <Link to="/requests" className="mt-3 inline-flex min-h-11 items-center font-medium text-link underline">Back to Chats</Link>
      </div>
    )
  }
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return <GroupView key={tripId} group={data!} reload={reload} />
}
