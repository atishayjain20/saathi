import { useRef, useState, type FormEvent } from 'react'
import { api, errorMessages } from './api'
import { Dialog, ErrorList, nameOrFallback } from './components'
import { REPORT_REASONS } from './labels'

const DETAILS_MAX = 1000

/** Reports a person, or with `path` (the photo's report URL) one album photo; `userId` is then not sent, the server knows the uploader. */
export default function ReportDialog({ userId, name, path, onClose }: { userId?: string; name: string | null; path?: string; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const reasonField = useRef<HTMLSelectElement>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!reason) {
      setErrors(['Choose a reason.'])
      reasonField.current?.focus()
      return
    }
    setBusy(true)
    setErrors([])
    try {
      const trimmed = details.trim()
      await api(path ?? '/reports', { method: 'POST', body: { ...(!path && { reportedUserId: userId }), reason, ...(trimmed && { details: trimmed }) } })
      setSent(true)
    } catch (error) {
      setErrors(errorMessages(error))
    }
    setBusy(false)
  }

  return (
    <Dialog title={path ? `Report photo from ${nameOrFallback(name)}` : `Report ${nameOrFallback(name)}`} onClose={onClose}>
      {sent ? (
        <>
          <p role="status">Thank you. We will review your report within 24 hours.</p>
          <button type="button" className="btn mt-4" onClick={onClose}>Close</button>
        </>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          <div>
            <label htmlFor="report-reason" className="label">Reason</label>
            <select id="report-reason" ref={reasonField} className="field" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={errors.length > 0 && !reason ? true : undefined}>
              <option value="">Choose a reason</option>
              {REPORT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="report-details" className="label">Details (optional)</label>
            <textarea id="report-details" className="field" rows={4} maxLength={DETAILS_MAX} value={details} onChange={(e) => setDetails(e.target.value)} />
            <p className="hint">What happened? {DETAILS_MAX} characters at most.</p>
          </div>
          <ErrorList messages={errors} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn" disabled={busy}>Send report</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
