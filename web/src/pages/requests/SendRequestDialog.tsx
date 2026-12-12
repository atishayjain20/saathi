import { useState, type FormEvent } from 'react'
import { api, errorMessages } from '../../api'
import { Dialog, ErrorList, nameOrFallback } from '../../components'

const MESSAGE_MAX = 300

export default function SendRequestDialog({ tripId, ownerName, onSent, onClose }: { tripId: string; ownerName: string | null; onSent: () => void; onClose: () => void }) {
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setErrors([])
    try {
      const trimmed = message.trim()
      await api(`/trips/${tripId}/requests`, { method: 'POST', body: trimmed ? { message: trimmed } : {} })
      onSent()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Send a request to ${nameOrFallback(ownerName)}`} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div>
          <label htmlFor="request-message" className="label">Message (optional)</label>
          <textarea id="request-message" className="field" rows={4} maxLength={MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
          <p className="hint">Say hello and why you would like to travel together. {MESSAGE_MAX} characters at most.</p>
        </div>
        <ErrorList messages={errors} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn" disabled={busy}>Send</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  )
}
