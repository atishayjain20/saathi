import { useState, type FormEvent } from 'react'
import { api, ApiError, errorMessages, type IdType, type User } from '../api'
import { useAuth } from '../auth'
import { AlertIcon } from '../components'
import { uploadImage, validateImageFile } from '../image'
import { ID_TYPES } from '../labels'
import PushPrompt from '../PushPrompt'
import SelfieCamera from './SelfieCamera'
import { sanitizeLast4 } from '../validation'

const UIDAI_URL = 'https://myaadhaar.uidai.gov.in/'

export default function Verify() {
  const { user, setUser } = useAuth()
  const [idType, setIdType] = useState<IdType>('AADHAAR_MASKED')
  const [image, setImage] = useState<File | null>(null)
  const [selfie, setSelfie] = useState<File | null>(null)
  const [selfieStep, setSelfieStep] = useState(0) // a new number starts the selfie step again, with a new pose
  const [last4, setLast4] = useState('')
  const [errors, setErrors] = useState<{ image?: string; last4?: string; selfie?: string }>({})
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
    if (!selfie) found.selfie = 'Take a live selfie.'
    setErrors(found)
    setFormErrors([])
    if (found.image || found.last4 || found.selfie) {
      document.getElementById(found.image ? 'idImage' : found.last4 ? 'last4' : 'selfie-action')?.focus()
      return
    }
    setBusy(true)
    try {
      const selfieKey = await uploadImage(selfie!, '/me/id-verification/selfie-upload-url')
      const idImageKey = await uploadImage(image!, '/me/id-verification/upload-url')
      setUser(await api<User>('/me/id-verification', { method: 'POST', body: { idType, idLast4: last4, idImageKey, selfieKey } }))
      setImage(null)
      setSelfie(null)
      setLast4('')
    } catch (e) {
      // Any 409 restarts the selfie step; the usual cause is a lost pose ("Take your selfie again"), and a new pose is cheap.
      if (e instanceof ApiError && e.status === 409) {
        setSelfie(null)
        setSelfieStep((step) => step + 1)
      }
      setFormErrors(errorMessages(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="h1">Verify your ID</h1>
      <p className="mt-1 text-muted">
        Only verified travellers can like others. We check each ID by hand, usually within 24 hours.
      </p>

      {status !== 'NONE' && (
        <div role="status" className="mt-5 flex items-start gap-4 rounded-3xl bg-surface p-5">
          {/* One icon per state, so the status is not shown by colour alone. */}
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-14 shrink-0 text-primary" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            {status === 'PENDING' && <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
            {status === 'APPROVED' && <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>}
            {status === 'REJECTED' && <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M12 8v5M12 16.5v.01" /></>}
          </svg>
          <div>
          {status === 'PENDING' && <p>Your ID is under review. We will finish within 24 hours.</p>}
          {status === 'APPROVED' && <p>You are verified. You can like travellers.</p>}
          {status === 'REJECTED' && <p>Your ID was rejected. Upload a clearer image or a different ID and try again.</p>}
          {status === 'REJECTED' && user!.rejectionReason && <p className="mt-1 font-medium">{user!.rejectionReason}</p>}
          {user!.idNumberMasked && (
            <p className="mt-1 text-sm text-muted">{idLabel}: {user!.idNumberMasked}</p>
          )}
          </div>
        </div>
      )}

      {status === 'PENDING' && <PushPrompt question="Get notified when your ID is checked?" className="mt-4 rounded-3xl p-5" />}

      {canSubmit && (
        <form onSubmit={submit} noValidate className="mt-6 space-y-6">
          <div>
            <label htmlFor="idType" className="label">ID type</label>
            <select id="idType" className="field" value={idType} onChange={(e) => setIdType(e.target.value as IdType)}>
              {ID_TYPES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
            {idType === 'AADHAAR_MASKED' && (
              <p className="hint">
                Use the masked Aadhaar, which hides the first 8 digits.
                <a href={UIDAI_URL} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center font-medium text-link underline">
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
            {errors.image && <p id="image-error" className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{errors.image}</p>}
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
            {errors.last4 && <p id="last4-error" className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{errors.last4}</p>}
          </div>

          <SelfieCamera
            key={selfieStep}
            error={errors.selfie}
            disabled={busy}
            onChange={(photo) => {
              setSelfie(photo)
              setErrors((prev) => ({ ...prev, selfie: undefined }))
            }}
          />

          {formErrors.length > 0 && (
            <div role="alert" className="error">
              {formErrors.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
            </div>
          )}
          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-5 bg-canvas px-5 py-3 shadow-[0_-8px_12px_-8px_rgb(0_0_0/0.15)] md:static md:mx-0 md:px-0 md:shadow-none">
            <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Uploading…' : 'Submit for verification'}</button>
          </div>
        </form>
      )}
    </div>
  )
}
