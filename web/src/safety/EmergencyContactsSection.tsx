import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth'
import { ErrorList } from '../components'
import { clearContacts, MAX_CONTACTS, saveContacts, useEmergencyContacts, validateContact, type Contact } from './contacts'
import LocationDisclosure from './LocationDisclosure'
import { hasSeenDisclosure, markDisclosureSeen, readLocationPermission, requestLocationPermission } from './location'

const NOTE_ALLOWED = 'Location is allowed for SOS.'
const NOTE_BLOCKED = 'Location is blocked for Saathi. Allow it in your browser or phone settings, then try again.'

/** "+919812345678" as "+91 98123 45678". */
const display = (phone: string) => `+91 ${phone.slice(3, 8)} ${phone.slice(8)}`

/** Up to 3 people SOS messages. Saved on this phone only. */
export default function EmergencyContactsSection() {
  const { user } = useAuth()
  const { senderName, contacts } = useEmergencyContacts()
  const [name, setName] = useState('')
  const [digits, setDigits] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [asking, setAsking] = useState(false)
  const [locationNote, setLocationNote] = useState('')

  function store(next: Contact[]) {
    if (next.length === 0) clearContacts()
    else saveContacts({ userId: user?.id, senderName: user?.name?.split(' ')[0] || senderName, contacts: next })
  }

  function add(event: FormEvent) {
    event.preventDefault()
    const problem = validateContact(name, digits, contacts)
    if (problem) return setErrors([problem])
    store([...contacts, { name: name.trim(), phone: `+91${digits}` }])
    setName('')
    setDigits('')
    setErrors([])
  }

  async function allowLocation() {
    if (await readLocationPermission() === 'denied' || (await requestLocationPermission()) === 'denied') setLocationNote(NOTE_BLOCKED)
    else setLocationNote(NOTE_ALLOWED)
  }

  return (
    <section aria-labelledby="contacts-heading" className="rounded-3xl bg-surface p-5">
      <h2 id="contacts-heading" className="text-xl font-bold">Emergency contacts</h2>
      <p className="hint">Add up to {MAX_CONTACTS} people. The SOS button puts your location in a message to them, and you press send.</p>
      <p className="hint">Saved only on this phone. Saathi's servers never see them.</p>
      {contacts.length > 0 && (
        <ul className="mt-2">
          {contacts.map((contact) => (
            <li key={contact.phone} className="row">
              <span className="grow">
                <span className="block font-medium">{contact.name}</span>
                <span className="block text-sm text-muted">{display(contact.phone)}</span>
              </span>
              <button type="button" className="btn-secondary btn-sm" aria-label={`Remove ${contact.name}`} onClick={() => store(contacts.filter((c) => c !== contact))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {contacts.length < MAX_CONTACTS ? (
        <form onSubmit={add} noValidate className="mt-3 space-y-3">
          <div>
            <label htmlFor="contact-name" className="label">Name</label>
            <input id="contact-name" className="field" autoComplete="off" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="contact-phone" className="label">Mobile number</label>
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="field flex w-auto items-center text-muted">+91</span>
              <input id="contact-phone" className="field" inputMode="numeric" autoComplete="off" value={digits} onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 10))} />
            </div>
          </div>
          <ErrorList messages={errors} />
          <button type="submit" className="btn-secondary w-full">Add contact</button>
        </form>
      ) : (
        <p className="hint mt-2">You have added the most you can (up to {MAX_CONTACTS}). Remove one to add another.</p>
      )}
      <div className="mt-3">
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={async () => (hasSeenDisclosure() ? allowLocation() : setAsking(true))}
        >
          Allow location for SOS
        </button>
        {locationNote && <p role="status" className="hint">{locationNote}</p>}
      </div>
      {asking && (
        <LocationDisclosure
          onCancel={() => setAsking(false)}
          onContinue={() => {
            markDisclosureSeen()
            setAsking(false)
            void allowLocation()
          }}
        />
      )}
    </section>
  )
}
