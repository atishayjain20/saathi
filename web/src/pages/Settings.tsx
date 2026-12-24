import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errorMessages } from '../api'
import { useAuth } from '../auth'
import { Avatar, ConfirmDialog, ErrorList, LoadFailed, nameOrFallback } from '../components'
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
    <section aria-labelledby="blocked-heading">
      <h2 id="blocked-heading" className="text-lg font-semibold">Blocked people</h2>
      <p className="hint">Blocked people cannot see your trips or messages, and you cannot see theirs.</p>
      <div className="mt-3">
        {loading && <p role="status">Loading…</p>}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        <ErrorList messages={errors} />
        {data && data.length === 0 && <p>You have not blocked anyone.</p>}
        {data && data.length > 0 && (
          <ul className="space-y-3">
            {data.map((person) => (
              <li key={person.userId} className="card flex items-center gap-3">
                <Avatar url={person.photoUrl} name={person.name} />
                <span className="grow font-medium">{nameOrFallback(person.name)}</span>
                <button type="button" className="btn-secondary" disabled={busyId === person.userId} aria-label={`Unblock ${nameOrFallback(person.name)}`} onClick={() => unblock(person)}>Unblock</button>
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
    <section aria-labelledby="delete-heading">
      <h2 id="delete-heading" className="text-lg font-semibold">Delete account</h2>
      <p className="mt-1">This removes your profile, photo, ID image, ID details and phone number, closes your trips and ends your matches. It cannot be undone.</p>
      <button type="button" className="btn-secondary mt-3" onClick={() => setOpen(true)}>Delete my account</button>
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
    <section aria-labelledby="appearance-heading">
      <h2 id="appearance-heading" className="text-lg font-semibold">Appearance</h2>
      <fieldset className="mt-2">
        <legend className="label">Theme</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(THEME_LABEL) as ThemeChoice[]).map((value) => (
            <label key={value} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border-2 border-line-strong bg-surface px-5 font-semibold has-checked:border-primary has-checked:bg-primary has-checked:text-on-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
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

export default function Settings() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Settings</h1>
      <Appearance />
      <BlockedUsers />
      <DeleteAccount />
      <section aria-labelledby="legal-heading">
        <h2 id="legal-heading" className="text-lg font-semibold">Legal</h2>
        <p className="mt-2 flex flex-wrap gap-x-4">
          <Link to="/privacy" className="inline-flex min-h-11 items-center font-medium text-link underline">Privacy Policy</Link>
          <Link to="/terms" className="inline-flex min-h-11 items-center font-medium text-link underline">Terms</Link>
        </p>
      </section>
    </div>
  )
}
