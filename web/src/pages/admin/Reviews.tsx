import { useState } from 'react'
import { api, errorMessages, type VerificationStatus } from '../../api'
import { AlertIcon, Avatar, Card, CardList, LoadFailed, Loading, nameOrFallback } from '../../components'
import { formatDateRangeShort, formatDateTime } from '../../dates'
import { useApiData } from '../../useApiData'

interface Review {
  id: string
  stars: number
  comment: string | null
  createdAt: string
  trip: { destCity: string; dateFrom: string; dateTo: string }
  reviewer: { id: string; name: string | null }
  reviewee: { id: string; name: string | null; photoUrl: string | null; verificationStatus: VerificationStatus; bannedAt: string | null }
  revieweeReportedReviewer: boolean
}

const NOTE_MAX = 500

function ReviewCard({ review, onDone }: { review: Review; onDone: () => void }) {
  const { reviewee } = review
  const revieweeName = nameOrFallback(reviewee.name)
  const [confirmingBan, setConfirmingBan] = useState(false)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  async function resolve(body: { action: 'KEEP' | 'HIDE' | 'BAN'; note?: string }) {
    setBusy(true)
    setErrors([])
    try {
      await api(`/admin/reviews/${review.id}/resolve`, { method: 'POST', body })
      onDone()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Card title={`Low rating of ${revieweeName}`}>
      <div className="flex gap-3">
        <Avatar url={reviewee.photoUrl} name={reviewee.name} />
        <div>
          <h2 className="text-[1.0625rem] font-bold">{revieweeName}</h2>
          <p className="hint">
            ID status: {reviewee.verificationStatus.toLowerCase()}
            {reviewee.bannedAt && ', already banned'}
          </p>
        </div>
      </div>
      <p className="mt-3 font-medium">{review.stars} of 5 stars</p>
      <p className="mt-1">{review.comment ?? <span className="text-muted">No comment</span>}</p>
      <p className="hint">By {nameOrFallback(review.reviewer.name)} on {formatDateTime(review.createdAt)}</p>
      <p className="hint">Trip to {review.trip.destCity}, {formatDateRangeShort(review.trip.dateFrom, review.trip.dateTo)}</p>
      {review.revieweeReportedReviewer && (
        <p className="mt-2 flex items-start gap-2 font-medium text-danger"><AlertIcon className="mt-0.5 size-5" />{revieweeName} has reported this reviewer</p>
      )}

      {confirmingBan && (
        <div className="mt-3">
          <p className="font-medium">Ban {revieweeName}? They are logged out and cannot sign up again with this number.</p>
          <label htmlFor={`note-${review.id}`} className="label mt-2">Note (optional)</label>
          <textarea id={`note-${review.id}`} className="field" rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      {errors.length > 0 && <div role="alert" className="error">{errors.map((message) => <p key={message}>{message}</p>)}</div>}

      <div className="mt-3 flex flex-wrap gap-2">
        {confirmingBan ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={() => resolve({ action: 'BAN', ...(note.trim() && { note: note.trim() }) })}>Confirm ban</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmingBan(false)}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => resolve({ action: 'KEEP' })}>Keep</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => resolve({ action: 'HIDE' })}>Hide rating</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirmingBan(true)}>Ban</button>
          </>
        )}
      </div>
    </Card>
  )
}

export default function Reviews() {
  const { data, error, loading, setData, retry } = useApiData<Review[]>('/admin/reviews')

  if (loading) return <Loading />
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return (
    <CardList
      heading="Low ratings"
      empty="No low ratings to check."
      items={data!}
      setItems={setData}
      getId={(r) => r.id}
      renderCard={(review, done) => <ReviewCard review={review} onDone={done} />}
    />
  )
}
