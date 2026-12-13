import { useState } from 'react'
import { api, ApiError, errorMessages, type City, type Gender, type IdType, type VerificationStatus } from '../../api'
import { Avatar, Card, CardList, LoadFailed, nameOrFallback } from '../../components'
import { formatDateTime } from '../../dates'
import { GENDER_LABEL, ID_TYPE_LABEL } from '../../labels'
import { useApiData } from '../../useApiData'

interface Submission {
  userId: string
  name: string | null
  age: number
  gender: Gender
  homeCity: City
  photoUrl: string | null
  idType: IdType
  idNumberMasked: string
  submittedAt: string | null
  /** Sent back with approve/reject so the server can refuse if the profile changed meanwhile. */
  updatedAt: string
  duplicates: Duplicates
}

interface Duplicates {
  sameIdAccounts: { userId: string; name: string | null; verificationStatus: VerificationStatus; banned: boolean }[]
  earlierAccountsOnNumber: number
  earlierReports: number
  matchesBannedId: boolean
}

const STATUS_LABEL: Record<VerificationStatus, string> = { NONE: 'no ID sent', PENDING: 'ID pending', APPROVED: 'verified', REJECTED: 'ID rejected' }
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const REASON_MIN = 3
const REASON_MAX = 300

function SubmissionCard({ submission, onDone, onReload }: { submission: Submission; onDone: () => void; onReload: () => void }) {
  const { userId, updatedAt } = submission
  const name = nameOrFallback(submission.name)
  const [idImageUrl, setIdImageUrl] = useState<string | null>(null)
  const [idLoaded, setIdLoaded] = useState(false)
  // The one reason box serves both Reject and Ban.
  const [asking, setAsking] = useState<'reject' | 'ban' | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const base = `/admin/verifications/${userId}`
  const { sameIdAccounts, earlierAccountsOnNumber, earlierReports, matchesBannedId } = submission.duplicates
  const warnings = [
    ...(sameIdAccounts.length > 0
      ? [`Same ID details as: ${sameIdAccounts.map((a) => `${nameOrFallback(a.name)} (${STATUS_LABEL[a.verificationStatus]}${a.banned ? ', banned' : ''})`).join(', ')}`]
      : []),
    ...(earlierAccountsOnNumber > 0 ? [`${plural(earlierAccountsOnNumber, 'earlier account')} on this number, ${plural(earlierReports, 'report')}`] : []),
    ...(matchesBannedId ? ['Matches the ID of a banned account'] : []),
  ]

  async function viewId() {
    setBusy(true)
    setErrors([])
    setIdLoaded(false)
    try {
      setIdImageUrl((await api<{ url: string }>(`${base}/id-image-url`, { method: 'POST' })).url)
    } catch (error) {
      setIdImageUrl(null)
      setErrors(error instanceof ApiError && error.status === 409 ? ['ID image changed, ask user to re-upload'] : errorMessages(error))
    }
    setBusy(false)
  }

  async function review(path: string, body: object) {
    setBusy(true)
    setErrors([])
    try {
      await api(`${base}/${path}`, { method: 'POST', body })
      onDone()
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409
      setConflict(isConflict)
      if (isConflict) setIdLoaded(false) // the profile changed: the admin must look at the ID again before approving
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  function confirm() {
    const trimmed = reason.trim()
    if (trimmed.length < REASON_MIN || trimmed.length > REASON_MAX) {
      setReasonError(`Write a reason of ${REASON_MIN} to ${REASON_MAX} characters.`)
      return
    }
    setReasonError('')
    if (asking === 'ban') ban(trimmed)
    else review('reject', { reason: trimmed, seenUpdatedAt: updatedAt })
  }

  async function ban(trimmed: string) {
    setBusy(true)
    setErrors([])
    try {
      await api(`/admin/users/${userId}/ban`, { method: 'POST', body: { reason: trimmed } })
      onDone()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Card title={name}>
      <div className="flex gap-3">
        <Avatar url={submission.photoUrl} name={submission.name} />
        <div>
          <h2 className="text-lg font-semibold">{name}</h2>
          <p>{submission.age}, {GENDER_LABEL[submission.gender]}</p>
          <p>{submission.homeCity.name}, {submission.homeCity.state}</p>
        </div>
      </div>
      <p className="mt-3">{ID_TYPE_LABEL[submission.idType]}: <span className="font-mono">{submission.idNumberMasked}</span></p>
      <p className="hint">Submitted {submission.submittedAt ? formatDateTime(submission.submittedAt) : 'Unknown'}</p>
      {warnings.length > 0 && (
        <div role="group" aria-label="Warning" className="mt-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm font-medium">
          {warnings.map((line) => <p key={line}>{line}</p>)}
        </div>
      )}

      {idImageUrl && (
        <img
          key={idImageUrl}
          src={idImageUrl}
          alt={`ID document of ${name}`}
          onLoad={() => setIdLoaded(true)}
          onError={() => setErrors(['The ID image could not be loaded. Try View ID again.'])}
          className="mt-3 max-h-96 w-full rounded-lg border border-stone-300 object-contain"
        />
      )}

      {asking && (
        <div className="mt-3">
          {asking === 'ban' && <p className="font-medium">Ban {name}? They are logged out and cannot sign up again with this number.</p>}
          <label htmlFor={`reason-${userId}`} className="label">Reason for {asking === 'ban' ? 'ban' : 'rejection'} ({REASON_MIN} to {REASON_MAX} characters)</label>
          <textarea id={`reason-${userId}`} className="field" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby={reasonError ? `reason-error-${userId}` : undefined} />
          {reasonError && <p id={`reason-error-${userId}`} className="error">{reasonError}</p>}
        </div>
      )}
      {errors.length > 0 && (
        <div role="alert" className="error">
          {errors.map((message) => <p key={message}>{message}</p>)}
          {conflict && <button type="button" className="btn-secondary mt-2" onClick={onReload}>Reload</button>}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" disabled={busy} onClick={viewId}>View ID</button>
        {asking ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={confirm}>{asking === 'ban' ? 'Confirm ban' : 'Confirm reject'}</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
          </>
        ) : (
          <>
            {/* Approving without having seen the ID is not allowed: wait until the picture has really loaded. */}
            <button type="button" className="btn" disabled={busy || !idLoaded} onClick={() => review('approve', { seenUpdatedAt: updatedAt })}>Approve</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking('reject')}>Reject</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking('ban')}>Ban</button>
          </>
        )}
      </div>
    </Card>
  )
}

export default function Verifications() {
  const { data, error, loading, setData, retry } = useApiData<Submission[]>('/admin/verifications?status=PENDING')

  if (loading) return <p role="status">Loading…</p>
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return (
    <CardList
      heading="IDs waiting for review"
      empty="No IDs waiting for review."
      items={data!}
      setItems={setData}
      getId={(s) => s.userId}
      renderCard={(submission, done) => <SubmissionCard submission={submission} onDone={done} onReload={retry} />}
    />
  )
}
