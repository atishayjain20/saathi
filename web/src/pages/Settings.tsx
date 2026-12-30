import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errorMessages, type User } from '../api'
import { useAuth } from '../auth'
import { Avatar, ConfirmDialog, ErrorList, LoadFailed, Loading, nameOrFallback } from '../components'
import { usePush } from '../push'
import EmergencyContactsSection from '../safety/EmergencyContactsSection'
import LiveShareSheet from '../safety/LiveShareSheet'
import { LINK_LABEL, useLiveShares } from '../safety/LiveSharesProvider'
import ShareBanner from '../safety/ShareBanner'
import { readThemeChoice, saveThemeChoice, type ThemeChoice } from '../theme'
import { useApiData } from '../useApiData'

interface BlockedUser {
  userId: string
  name: string | null
  photoUrl: string | null
  createdAt: string
}

function BlockedUsers() {
  const { data, error, loading, setData, retry } = useApiData<BlockedUser[]>('/blocks')
  const [errors, setErrors] = useState<string[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  async function unblock(person: BlockedUser) {
    setBusyId(person.userId)
    setErrors([])
    try {
      await api(`/blocks/${person.userId}`, { method: 'DELETE' })
      setData(data!.filter((b) => b.userId !== person.userId))
    } catch (e) {
      setErrors(errorMessages(e))
    }
    setBusyId(null)
  }

  return (
    <section aria-labelledby="blocked-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="blocked-heading" className="text-xl font-bold">Blocked people</h2>
      <p className="hint">Blocked people cannot see your trips or messages, and you cannot see theirs.</p>
      <div className="mt-3">
        {loading && <Loading rows={1} className="h-14" />}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        <ErrorList messages={errors} />
        {data && data.length === 0 && <p>You have not blocked anyone.</p>}
        {data && data.length > 0 && (
          <ul>
            {data.map((person) => (
              <li key={person.userId} className="row">
                <Avatar url={person.photoUrl} name={person.name} />
                <span className="grow font-medium">{nameOrFallback(person.name)}</span>
                <button type="button" className="btn-secondary btn-sm" disabled={busyId === person.userId} aria-label={`Unblock ${nameOrFallback(person.name)}`} onClick={() => unblock(person)}>Unblock</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function DeleteAccount() {
  const { endSession } = useAuth()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [deleted, setDeleted] = useState(false)
  const deletedRef = useRef(false)

  // Ending the session at once would send this protected page to /login. So go to the home page first, and
  // end the session when this page unmounts.
  useEffect(() => () => {
    if (deletedRef.current) endSession()
  }, [endSession])

  if (deleted) return <Navigate to="/" replace state={{ notice: 'Your account has been deleted' }} />

  return (
    <section aria-labelledby="delete-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="delete-heading" className="text-xl font-bold">Delete account</h2>
      <p className="mt-1">This removes your profile, photo, ID image, ID details and phone number, closes your trips and ends your matches. It cannot be undone.</p>
      <button type="button" className="mt-2 inline-flex min-h-11 items-center font-bold text-danger underline underline-offset-4" onClick={() => setOpen(true)}>Delete my account</button>
      {open && (
        <ConfirmDialog
          title="Delete your account?"
          confirmLabel="Yes, delete my account"
          confirmDisabled={typed !== 'DELETE'}
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            await api('/me', { method: 'DELETE' })
            deletedRef.current = true
            setDeleted(true)
          }}
        >
          <p>Deleting your account removes your profile, photo, ID image and ID details, phone number and notifications.</p>
          <p className="mt-2">Your likes and skips are removed. Your chat messages and trip notes are blanked, and your open chats are closed for the other person. Your trips are closed and your matches end.</p>
          <p className="mt-2">We keep reports made about or by you and the admin activity log, for safety and legal reasons, and a keyed fingerprint of your phone number, so a ban can still apply after you delete your account; numbers that were banned are kept as entered. Backups are kept for up to 7 days.</p>
          <p className="mt-2 font-medium">This cannot be undone.</p>
          <label htmlFor="delete-confirm" className="label mt-3">Type DELETE to confirm</label>
          <input id="delete-confirm" className="field" autoComplete="off" autoCapitalize="characters" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </ConfirmDialog>
      )}
    </section>
  )
}

const THEME_LABEL: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' }

function Appearance() {
  const [choice, setChoice] = useState(readThemeChoice)
  return (
    <section aria-labelledby="appearance-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="appearance-heading" className="text-xl font-bold">Appearance</h2>
      <fieldset className="mt-2">
        <legend className="label">Theme</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(THEME_LABEL) as ThemeChoice[]).map((value) => (
            <label key={value} className="choice px-5 font-semibold">
              <input type="radio" name="theme" value={value} className="sr-only" checked={choice === value} onChange={() => (setChoice(value), saveThemeChoice(value))} />
              {THEME_LABEL[value]}
            </label>
          ))}
        </div>
        <p className="hint">System follows your phone's setting. Saved on this device.</p>
      </fieldset>
    </section>
  )
}

function Notifications() {
  const push = usePush()
  const { user, setUser } = useAuth()
  const [saving, setSaving] = useState(false)
  const [saveErrors, setSaveErrors] = useState<string[]>([])
  const [testing, setTesting] = useState(false)
  const [sent, setSent] = useState(false)
  const [testErrors, setTestErrors] = useState<string[]>([])
  if (!push.available) return null

  async function sendTest() {
    setTesting(true)
    setSent(false)
    setTestErrors([])
    try {
      await api('/push/test', { method: 'POST' })
      setSent(true)
    } catch (e) {
      setTestErrors(errorMessages(e))
    }
    setTesting(false)
  }

  // Not optimistic: the switch shows the saved value, so a failed save leaves it as it was.
  async function saveNotifyNewTravellers(notifyNewTravellers: boolean) {
    setSaving(true)
    setSaveErrors([])
    try {
      setUser(await api<User>('/me', { method: 'PATCH', body: { notifyNewTravellers } }))
    } catch (e) {
      setSaveErrors(errorMessages(e))
    }
    setSaving(false)
  }
  const hint =
    push.support === 'ios-home-screen'
      ? 'On iPhone, first add Saathi to your Home Screen (Share, then Add to Home Screen), then turn this on here.'
      : push.permission === 'denied'
        ? 'Notifications are blocked. Allow them for Saathi in your browser or phone settings.'
        : 'Matches, messages and ID results. Saved on this device.'
  return (
    <section aria-labelledby="notifications-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="notifications-heading" className="text-xl font-bold">Notifications</h2>
      <label className="mt-2 flex min-h-11 items-center justify-between gap-4 font-semibold">
        Push notifications on this device
        <input
          type="checkbox"
          role="switch"
          className="size-6 shrink-0 accent-primary"
          checked={push.enabled}
          disabled={push.busy || push.support === 'ios-home-screen' || push.permission === 'denied'}
          aria-describedby="notifications-hint"
          onChange={push.enabled ? push.disable : push.enable}
        />
      </label>
      <p id="notifications-hint" className="hint">{hint}</p>
      <ErrorList messages={push.errors} />
      {push.enabled && (
        <>
          <label className="mt-2 flex min-h-11 items-center justify-between gap-4 font-semibold">
            New travellers on my trips
            <input
              type="checkbox"
              role="switch"
              className="size-6 shrink-0 accent-primary"
              checked={user!.notifyNewTravellers}
              disabled={saving}
              aria-describedby="new-travellers-hint"
              onChange={(e) => saveNotifyNewTravellers(e.target.checked)}
            />
          </label>
          <p id="new-travellers-hint" className="hint">A push when someone new is going where and when you are. At most one a day per trip.</p>
          <ErrorList messages={saveErrors} />
          <button type="button" className="btn-secondary mt-3 w-full" disabled={testing} onClick={sendTest}>Send a test notification</button>
          {/* Always rendered, so screen readers announce the text when it fills in. */}
          <p role="status" className="hint">{sent && "Sent. It should arrive in a few seconds. If it doesn't, check that notifications for Saathi are allowed in your phone or browser settings."}</p>
          <ErrorList messages={testErrors} />
        </>
      )}
    </section>
  )
}

/** Share where I am with family through a link anyone can open. Hidden while the server has live location off. */
function LiveLocation() {
  const { enabled } = useLiveShares()
  const [open, setOpen] = useState(false)
  if (!enabled) return null
  return (
    <section aria-labelledby="live-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="live-heading" className="text-xl font-bold">Live location</h2>
      <p className="hint">Let family follow where you are on a map, for 1, 4 or 8 hours, with a link. You can also share from a chat or a group.</p>
      <ShareBanner className="mt-3 rounded-2xl border" />
      <button type="button" className="btn-secondary mt-3 w-full" onClick={() => setOpen(true)}>Share with family</button>
      {open && <LiveShareSheet target={{ audience: 'LINK', label: LINK_LABEL }} onClose={() => setOpen(false)} />}
    </section>
  )
}

export default function Settings() {
  return (
    <div className="space-y-4">
      <h1 className="h1 mb-2">Settings</h1>
      <Appearance />
      <Notifications />
      <EmergencyContactsSection />
      <LiveLocation />
      <BlockedUsers />
      <section aria-labelledby="legal-heading" className="rounded-3xl bg-surface p-5">
        <h2 id="legal-heading" className="text-xl font-bold">Legal</h2>
        <p className="mt-1 flex flex-wrap gap-x-4">
          <Link to="/privacy" className="inline-flex min-h-11 items-center font-medium text-link underline">Privacy Policy</Link>
          <Link to="/terms" className="inline-flex min-h-11 items-center font-medium text-link underline">Terms</Link>
        </p>
      </section>
      <DeleteAccount />
    </div>
  )
}
