import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errorMessages } from '../api'
import { useAuth } from '../auth'
import { Avatar, ConfirmDialog, ErrorList, LoadFailed, nameOrFallback } from '../components'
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
      <p className="hint">Blocked people cannot see your trips, requests or messages, and you cannot see theirs.</p>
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
      <p className="mt-1">This removes your profile, photo, ID image, ID details and phone number, closes your trips and cancels your requests. It cannot be undone.</p>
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
          <p className="mt-2">Your chat messages, request notes and trip notes are blanked, and your open chats are closed for the other person. Your trips are closed and your requests are cancelled.</p>
          <p className="mt-2">We keep reports made about or by you and the admin activity log, for safety and legal reasons, and a keyed fingerprint of your phone number, so a ban can still apply after you delete your account; numbers that were banned are kept as entered. Backups are kept for up to 7 days.</p>
          <p className="mt-2 font-medium">This cannot be undone.</p>
          <label htmlFor="delete-confirm" className="label mt-3">Type DELETE to confirm</label>
          <input id="delete-confirm" className="field" autoComplete="off" autoCapitalize="characters" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </ConfirmDialog>
      )}
    </section>
  )
}

export default function Settings() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Settings</h1>
      <BlockedUsers />
      <DeleteAccount />
      <section aria-labelledby="legal-heading">
        <h2 id="legal-heading" className="text-lg font-semibold">Legal</h2>
        <p className="mt-2 flex flex-wrap gap-x-4">
          <Link to="/privacy" className="inline-flex min-h-11 items-center font-medium text-teal-800 underline">Privacy Policy</Link>
          <Link to="/terms" className="inline-flex min-h-11 items-center font-medium text-teal-800 underline">Terms</Link>
        </p>
      </section>
    </div>
  )
}
