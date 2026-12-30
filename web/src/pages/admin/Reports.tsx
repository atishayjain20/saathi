import { useState } from 'react'
import { api, errorMessages, type VerificationStatus } from '../../api'
import { Avatar, Card, CardList, LoadFailed, Loading, nameOrFallback } from '../../components'
import { formatDateTime } from '../../dates'
import { useApiData } from '../../useApiData'

interface Report {
  id: string
  reason: string
  details: string | null
  createdAt: string
  reporter: { id: string; name: string | null }
  /** Set when the report is about an album photo: a signed link to it. */
  albumPhotoUrl?: string | null
  reported: { id: string; name: string | null; photoUrl: string | null; verificationStatus: VerificationStatus; bannedAt: string | null }
}

const NOTE_MAX = 500

function ReportCard({ report, onDone }: { report: Report; onDone: () => void }) {
  const { reported } = report
  const reportedName = nameOrFallback(reported.name)
  const [confirmingBan, setConfirmingBan] = useState(false)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  async function resolve(body: { action: 'DISMISS' | 'BAN'; note?: string }) {
    setBusy(true)
    setErrors([])
    try {
      await api(`/admin/reports/${report.id}/resolve`, { method: 'POST', body })
      onDone()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Card title={`Report about ${reportedName}`}>
      <div className="flex gap-3">
        <Avatar url={reported.photoUrl} name={reported.name} />
        <div>
          <h2 className="text-[1.0625rem] font-bold">{reportedName}</h2>
          <p className="hint">
            ID status: {reported.verificationStatus.toLowerCase()}
            {reported.bannedAt && ', already banned'}
          </p>
        </div>
      </div>
      {report.albumPhotoUrl && <img src={report.albumPhotoUrl} alt="Reported album photo" className="mt-3 max-h-80 w-full rounded-2xl bg-surface-muted object-contain" />}
      <p className="mt-3 font-medium">{report.reason}</p>
      {report.details && <p className="mt-1">{report.details}</p>}
      <p className="hint">Reported by {nameOrFallback(report.reporter.name)} on {formatDateTime(report.createdAt)}</p>

      {confirmingBan && (
        <div className="mt-3">
          <p className="font-medium">Ban {reportedName}? They are logged out and cannot sign up again with this number.</p>
          <label htmlFor={`note-${report.id}`} className="label mt-2">Note (optional)</label>
          <textarea id={`note-${report.id}`} className="field" rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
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
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => resolve({ action: 'DISMISS' })}>Dismiss</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirmingBan(true)}>Ban</button>
          </>
        )}
      </div>
    </Card>
  )
}

export default function Reports() {
  const { data, error, loading, setData, retry } = useApiData<Report[]>('/admin/reports?status=OPEN')

  if (loading) return <Loading />
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  return (
    <CardList
      heading="Open reports"
      empty="No open reports."
      items={data!}
      setItems={setData}
      getId={(r) => r.id}
      renderCard={(report, done) => <ReportCard report={report} onDone={done} />}
    />
  )
}
