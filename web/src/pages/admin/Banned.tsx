import { useState } from 'react'
import { api, ApiError, errorMessages } from '../../api'
import { Avatar, Card, CardList, LoadFailed, nameOrFallback } from '../../components'
import { formatDateTime } from '../../dates'
import { useApiData } from '../../useApiData'

interface BannedUser {
  id: string
  name: string | null
  photoUrl: string | null
  bannedAt: string
  banReason: string | null
}

function BannedCard({ user, onDone, onReload }: { user: BannedUser; onDone: () => void; onReload: () => void }) {
  const name = nameOrFallback(user.name)
  const [confirming, setConfirming] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)

  async function unban() {
    setBusy(true)
    setErrors([])
    try {
      await api(`/admin/users/${user.id}/unban`, { method: 'POST' })
      onDone()
    } catch (error) {
      setConflict(error instanceof ApiError && error.status === 409) // already unbanned: the list is out of date
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Card title={name}>
      <div className="flex gap-3">
        <Avatar url={user.photoUrl} name={user.name} />
        <div>
          <h2 className="text-lg font-semibold">{name}</h2>
          <p className="hint">Banned {formatDateTime(user.bannedAt)}</p>
          {user.banReason && <p>{user.banReason}</p>}
        </div>
      </div>
      {confirming && <p className="mt-3 font-medium">Unban {name}? They will be able to log in and use Saathi again.</p>}
      {errors.length > 0 && (
        <div role="alert" className="error">
          {errors.map((message) => <p key={message}>{message}</p>)}
          {conflict && <button type="button" className="btn-secondary mt-2" onClick={onReload}>Reload</button>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {confirming ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={unban}>Confirm unban</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" className="btn-secondary" onClick={() => setConfirming(true)}>Unban</button>
        )}
      </div>
    </Card>
  )
}

export default function Banned() {
  const { data, error, loading, setData, retry } = useApiData<BannedUser[]>('/admin/users?banned=true')

  if (loading) return <p role="status">Loading…</p>
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return (
    <CardList
      heading="Banned users"
      empty="No banned users."
      items={data!}
      setItems={setData}
      getId={(u) => u.id}
      renderCard={(user, done) => <BannedCard user={user} onDone={done} onReload={retry} />}
    />
  )
}
