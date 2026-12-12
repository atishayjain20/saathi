import { useState, type FormEvent } from 'react'
import { api, errorMessages, type IdType, type User } from '../api'
import { useAuth } from '../auth'
import { uploadImage, validateImageFile } from '../image'
import { sanitizeLast4 } from '../validation'

const ID_TYPES: { value: IdType; label: string }[] = [
  { value: 'AADHAAR_MASKED', label: 'Masked Aadhaar' },
  { value: 'DRIVING_LICENCE', label: 'Driving licence' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'VOTER_ID', label: 'Voter ID' },
]
const UIDAI_URL = 'https://myaadhaar.uidai.gov.in/'

export default function Verify() {
  const { user, setUser } = useAuth()
  const [idType, setIdType] = useState<IdType>('AADHAAR_MASKED')
  const [image, setImage] = useState<File | null>(null)
  const [last4, setLast4] = useState('')
  const [errors, setErrors] = useState<{ image?: string; last4?: string }>({})
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const status = user!.verificationStatus
  const idLabel = ID_TYPES.find((t) => t.value === user!.idType)?.label
  const canSubmit = status === 'NONE' || status === 'REJECTED'

  async function submit(event: FormEvent) {
    event.preventDefault()
    const found: typeof errors = {}
    if (!image) found.image = 'Choose a photo or scan of your ID.'
    if (last4.length !== 4) found.last4 = 'Enter exactly the last 4 characters of the ID number.'
    setErrors(found)
    setFormErrors([])
    if (found.image || found.last4) {
      document.getElementById(found.image ? 'idImage' : 'last4')?.focus()
      return
    }
    setBusy(true)
    try {
      const idImageKey = await uploadImage(image!, '/me/id-verification/upload-url')
      setUser(await api<User>('/me/id-verification', { method: 'POST', body: { idType, idLast4: last4, idImageKey } }))
      setImage(null)
      setLast4('')
    } catch (e) {
      setFormErrors(errorMessages(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Verify your ID</h1>
      <p className="mt-1 text-stone-700">
        Verified travellers can send and accept requests. We check each ID by hand, usually within 24 hours.
      </p>

      {status !== 'NONE' && (
        <div role="status" className="card mt-4">
          {status === 'PENDING' && <p>Your ID is under review. We will finish within 24 hours.</p>}
          {status === 'APPROVED' && <p>You are verified. You can send and accept requests.</p>}
          {status === 'REJECTED' && <p>Your ID was rejected. Upload a clearer image or a different ID and try again.</p>}
          {user!.idNumberMasked && (
            <p className="mt-1 text-sm text-stone-600">{idLabel}: {user!.idNumberMasked}</p>
          )}
        </div>
      )}

      {canSubmit && (
        <form onSubmit={submit} noValidate className="mt-5 space-y-5">
          <div>
            <label htmlFor="idType" className="label">ID type</label>
            <select id="idType" className="field" value={idType} onChange={(e) => setIdType(e.target.value as IdType)}>
              {ID_TYPES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
            {idType === 'AADHAAR_MASKED' && (
              <p className="hint">
                Use the masked Aadhaar, which hides the first 8 digits.
                <a href={UIDAI_URL} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center font-medium text-teal-800 underline">
                  Download it from UIDAI
                </a>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="idImage" className="label">Photo or scan of your ID</label>
            <input
              id="idImage"
              className="field"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-describedby={errors.image ? 'image-hint image-error' : 'image-hint'}
              aria-invalid={!!errors.image || undefined}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null
                const problem = file && validateImageFile(file)
                setImage(problem ? null : file)
                setErrors((prev) => ({ ...prev, image: problem || undefined }))
              }}
            />
            <p id="image-hint" className="hint">JPEG, PNG or WebP. Large photos are shrunk before upload. Only our verification team can see it.</p>
            {errors.image && <p id="image-error" className="error">{errors.image}</p>}
          </div>

          <div>
            <label htmlFor="last4" className="label">Last 4 characters of the ID number</label>
            <input
              id="last4"
              className="field w-40 uppercase tracking-widest"
              autoComplete="off"
              autoCapitalize="characters"
              value={last4}
              onChange={(e) => {
                setLast4(sanitizeLast4(e.target.value))
                setErrors((prev) => ({ ...prev, last4: undefined }))
              }}
              aria-describedby={errors.last4 ? 'last4-hint last4-error' : 'last4-hint'}
              aria-invalid={!!errors.last4 || undefined}
            />
            <p id="last4-hint" className="hint">We never store your full ID number, only these 4 characters.</p>
            {errors.last4 && <p id="last4-error" className="error">{errors.last4}</p>}
          </div>

          {formErrors.length > 0 && (
            <div role="alert" className="error">
              {formErrors.map((message) => <p key={message}>{message}</p>)}
            </div>
          )}
          <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Uploading…' : 'Submit for verification'}</button>
        </form>
      )}
    </div>
  )
}
