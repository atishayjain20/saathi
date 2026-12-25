import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errorMessages, type City, type Gender, type User } from '../api'
import { useAuth } from '../auth'
import CityPicker from '../CityPicker'
import { AlertIcon, Verified } from '../components'
import { useGuestTrips } from '../guestTrips'
import { ageFrom } from '../dates'
import { uploadImage, validateImageFile } from '../image'
import { isAdult, latestAdultDob } from '../validation'

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'MALE', label: 'Male' },
  { value: 'FEMALE', label: 'Female' },
  { value: 'OTHER', label: 'Other / prefer not to say' },
]
const LANGUAGES = ['English', 'Hindi', 'Bengali', 'Marathi', 'Telugu', 'Tamil', 'Gujarati', 'Urdu', 'Kannada', 'Malayalam', 'Odia', 'Punjabi', 'Assamese']
const BIO_MAX = 500
const LANGUAGES_MAX = 10 // the server rejects more
const NAME_MIN = 2
const NAME_MAX = 60

type Field = 'name' | 'dob' | 'gender' | 'city' | 'languages' | 'photo'
type Errors = Partial<Record<Field, string>>
// On-screen order (the photo card is first), and the element to focus when that field is the first one with a problem.
const FIELDS: [Field, string][] = [
  ['photo', 'photo'],
  ['name', 'name'],
  ['dob', 'dob'],
  ['gender', 'gender-MALE'],
  ['city', 'city'],
  ['languages', `language-${LANGUAGES[0]}`],
]

export default function Profile() {
  const { user, setUser } = useAuth()
  const navigate = useNavigate()
  const savedTrips = useGuestTrips().length
  const [name, setName] = useState(user!.name ?? '')
  const [dob, setDob] = useState(user!.dob?.slice(0, 10) ?? '')
  const [gender, setGender] = useState<Gender | null>(user!.gender)
  const [city, setCity] = useState<City | null>(user!.homeCity)
  const [languages, setLanguages] = useState(user!.languages)
  const [bio, setBio] = useState(user!.bio ?? '')
  const [photo, setPhoto] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [photoProblem, setPhotoProblem] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  // Release the browser's copy of a preview image when it is replaced or the page is left.
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview) }, [photoPreview])

  const problems: Errors = {}
  const trimmedName = name.trim()
  if (!trimmedName) problems.name = 'Enter your name.'
  else if (trimmedName.length < NAME_MIN || trimmedName.length > NAME_MAX) problems.name = `Your name must be ${NAME_MIN} to ${NAME_MAX} characters.`
  if (!dob) problems.dob = 'Enter your date of birth.'
  else if (!isAdult(dob)) problems.dob = 'You must be at least 18 years old to use Saathi.'
  if (!gender) problems.gender = 'Choose an option.'
  if (!city) problems.city = 'Start typing and pick your city from the list.'
  if (languages.length === 0) problems.languages = 'Pick at least one language.'
  if (photoProblem) problems.photo = photoProblem
  else if (!photo && !user!.photoUrl) problems.photo = 'Add a photo so other travellers know who they are meeting.'
  // Show problems only after the first submit (the photo type error shows at once), then keep them current.
  const errors: Errors = submitted ? problems : photoProblem ? { photo: photoProblem } : {}

  const shownPhoto = photoPreview ?? user!.photoUrl
  const previewLine = [dob && isAdult(dob) ? ageFrom(dob) : null, city && `${city.name}, ${city.state}`].filter(Boolean).join(', ')
  const idIsChecked = user!.verificationStatus === 'PENDING' || user!.verificationStatus === 'APPROVED'
  const changesIdDetails =
    idIsChecked && (trimmedName !== (user!.name ?? '') || dob !== (user!.dob?.slice(0, 10) ?? '') || gender !== user!.gender || photo !== null)

  function choosePhoto(file: File | undefined) {
    if (!file) return
    const problem = validateImageFile(file)
    setPhotoProblem(problem)
    setPhoto(problem ? null : file)
    if (!problem) setPhotoPreview(URL.createObjectURL(file))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    setFormErrors([])
    const firstInvalid = FIELDS.find(([field]) => problems[field])
    if (firstInvalid) {
      document.getElementById(firstInvalid[1])?.focus()
      return
    }
    setBusy(true)
    try {
      const photoKey = photo ? await uploadImage(photo, '/me/photo-upload-url') : undefined
      const updated = await api<User>('/me', {
        method: 'PATCH',
        body: { name: trimmedName, dob, gender, homeCityId: city!.id, languages, bio: bio.trim(), photoKey },
      })
      setUser(updated)
      navigate('/home')
    } catch (e) {
      setFormErrors(errorMessages(e))
      setBusy(false)
    }
  }

  const fieldError = (field: Field) => errors[field] && <p id={`${field}-error`} className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{errors[field]}</p>
  /** Space-separated ids of the hint and the error, so a screen reader reads both. */
  const describedBy = (field: Field, hintId?: string) =>
    [hintId, errors[field] && `${field}-error`].filter(Boolean).join(' ') || undefined
  const chip = (on: boolean) =>
    `inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-base disabled:border-line disabled:bg-surface-muted disabled:text-muted ${on ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink'}`

  return (
    <div>
      <h1 className="h1">{user!.profileComplete ? 'Edit your profile' : 'Set up your profile'}</h1>
      <p className="mt-1 text-muted">Other travellers see this once you connect. All fields except bio are required.</p>
      {!user!.profileComplete && savedTrips > 0 && (
        <p className="mt-3 rounded-2xl bg-primary-soft p-3 text-sm font-medium">
          You have {savedTrips} {savedTrips === 1 ? 'trip' : 'trips'} saved on this phone. {savedTrips === 1 ? 'It' : 'They'} will be added to your account when you finish your profile.
        </p>
      )}
      <form onSubmit={save} noValidate className="mt-6 space-y-8">
        <section aria-label="Profile preview" className="overflow-hidden rounded-3xl bg-surface">
          <div className="relative h-64 sm:h-80">
            {shownPhoto ? (
              <img src={shownPhoto} alt="Your profile photo" className="size-full object-cover" />
            ) : (
              <div aria-hidden="true" className="photo-fallback size-full text-8xl">{trimmedName.charAt(0).toUpperCase()}</div>
            )}
            <div className="absolute inset-x-0 bottom-0 space-y-1 bg-linear-to-t from-black/80 via-black/60 to-transparent p-4 pt-20 text-white">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-3xl font-extrabold tracking-tight">{trimmedName || 'Your name'}</p>
                {user!.verificationStatus === 'APPROVED' && <Verified />}
              </div>
              {previewLine && <p>{previewLine}</p>}
            </div>
          </div>
          <div className="p-4">
            <label htmlFor="photo" className="label">Photo</label>
            <input id="photo" className="block w-full text-base file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-primary-soft file:px-4 file:font-semibold file:text-link" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => choosePhoto(e.target.files?.[0])} aria-describedby={describedBy('photo', 'photo-hint')} aria-invalid={!!errors.photo || undefined} />
            <p id="photo-hint" className="hint">JPEG, PNG or WebP. Large photos are shrunk before upload.</p>
            {fieldError('photo')}
          </div>
        </section>

        <section aria-labelledby="about-heading" className="space-y-5 border-t border-line pt-6">
          <h2 id="about-heading" className="text-xl font-bold">About you</h2>
          <div>
            <label htmlFor="name" className="label">Name</label>
            <input id="name" className="field" autoComplete="name" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} aria-describedby={describedBy('name')} aria-invalid={!!errors.name || undefined} />
            {fieldError('name')}
          </div>

          <div>
            <label htmlFor="dob" className="label">Date of birth</label>
            <input id="dob" className="field" type="date" max={latestAdultDob()} autoComplete="bday" value={dob} onChange={(e) => setDob(e.target.value)} aria-describedby={describedBy('dob')} aria-invalid={!!errors.dob || undefined} />
            {fieldError('dob')}
          </div>

          <fieldset aria-describedby={describedBy('gender')}>
            <legend className="label">Gender</legend>
            <div className="space-y-2">
              {GENDERS.map(({ value, label }) => (
                <label key={value} htmlFor={`gender-${value}`} className="flex min-h-13 items-center gap-3 rounded-2xl border border-line-strong bg-surface px-4 py-2">
                  <input id={`gender-${value}`} type="radio" name="gender" value={value} className="size-5 accent-primary" checked={gender === value} onChange={() => setGender(value)} />
                  {label}
                </label>
              ))}
            </div>
            {fieldError('gender')}
          </fieldset>

          <div>
            <label htmlFor="city" className="label">Home city</label>
            <CityPicker id="city" value={city} onChange={setCity} describedBy={describedBy('city')} invalid={!!errors.city} />
            {fieldError('city')}
          </div>
        </section>

        <section className="border-t border-line pt-6">
          <fieldset aria-describedby={describedBy('languages', 'languages-hint')}>
            <legend className="label">Languages you speak</legend>
            <p id="languages-hint" className="hint mb-2">Pick up to {LANGUAGES_MAX} ({languages.length} picked).</p>
            <div className="flex flex-wrap gap-2">
              {LANGUAGES.map((language) => {
                const on = languages.includes(language)
                return (
                  <button
                    key={language}
                    id={`language-${language}`}
                    type="button"
                    aria-pressed={on}
                    disabled={!on && languages.length >= LANGUAGES_MAX}
                    className={chip(on)}
                    onClick={() => setLanguages(on ? languages.filter((l) => l !== language) : [...languages, language])}
                  >
                    {on && <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>}
                    {language}
                  </button>
                )
              })}
            </div>
            {fieldError('languages')}
          </fieldset>
        </section>

        <section className="border-t border-line pt-6">
          <label htmlFor="bio" className="label">Bio (optional)</label>
          <textarea id="bio" className="field" rows={4} maxLength={BIO_MAX} placeholder="What are you like to travel with?" value={bio} onChange={(e) => setBio(e.target.value)} aria-describedby="bio-count" />
          <p id="bio-count" className="hint text-right">{`${bio.length} / ${BIO_MAX}`}</p>
        </section>

        {changesIdDetails && (
          <p role="status" className="rounded-2xl border border-warn-line bg-warn-soft p-4 text-sm">
            Changing these sends your ID for re-check.
          </p>
        )}
        {formErrors.length > 0 && (
          <div role="alert" className="error">
            {formErrors.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
          </div>
        )}
        <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-5 bg-canvas px-5 py-3 shadow-[0_-8px_12px_-8px_rgb(0_0_0/0.15)] md:static md:mx-0 md:px-0 md:shadow-none">
          <button type="submit" className="btn w-full" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </div>
      </form>
    </div>
  )
}
