import { useState, type FormEvent } from 'react'
import { api, ApiError, errorMessages } from '../../api'
import { Dialog, ErrorList } from '../../components'

const COMMENT_MAX = 300
const STAR_LABELS = ['1 star – Poor', '2 stars – Fair', '3 stars – Good', '4 stars – Very good', '5 stars – Great']

/** A rating is final once sent. `onSaved` gets the stars, or nothing when the server says this trip was already rated. */
export default function ReviewDialog({ requestId, name, onSaved, onClose }: { requestId: string; name: string; onSaved: (stars?: number) => void; onClose: () => void }) {
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [alreadyRated, setAlreadyRated] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setErrors([])
    try {
      const trimmed = comment.trim()
      await api(`/requests/${requestId}/review`, { method: 'POST', body: { stars, ...(trimmed && { comment: trimmed }) } })
      onSaved(stars)
      return
    } catch (error) {
      setErrors(errorMessages(error))
      setAlreadyRated(error instanceof ApiError && error.status === 409)
    }
    setBusy(false)
  }

  return (
    <Dialog title={`Rate your trip with ${name}`} onClose={alreadyRated ? () => onSaved() : onClose}>
      {alreadyRated ? (
        <>
          <ErrorList messages={errors} />
          <button type="button" className="btn mt-4" onClick={() => onSaved()}>Close</button>
        </>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          <fieldset>
            <legend className="label">How was your trip with {name}?</legend>
            <div className="flex">
              {STAR_LABELS.map((label, i) => (
                <label key={label} className={`flex size-11 cursor-pointer items-center justify-center text-4xl has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${i < stars ? 'text-primary' : 'text-line-strong'}`}>
                  <input type="radio" name="stars" value={i + 1} className="sr-only" checked={stars === i + 1} onChange={() => setStars(i + 1)} />
                  <span aria-hidden="true">{i < stars ? '★' : '☆'}</span>
                  <span className="sr-only">{label}</span>
                </label>
              ))}
            </div>
            <p aria-hidden="true" className="hint">{stars ? STAR_LABELS[stars - 1] : 'Tap a star'}</p>
          </fieldset>
          <div>
            <label htmlFor="review-comment" className="label">Comment (optional)</label>
            <textarea id="review-comment" aria-describedby="review-comment-hint" className="field" rows={3} maxLength={COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} />
            <p id="review-comment-hint" className="hint">Only the Saathi team reads this. No phone numbers or links.</p>
          </div>
          <ErrorList messages={errors} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn" disabled={busy || stars === 0}>Send rating</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
