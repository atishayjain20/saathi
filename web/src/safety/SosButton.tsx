import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getRefreshToken } from '../api'
import { useAuth } from '../auth'
import { Dialog } from '../components'
import { useEmergencyContacts } from './contacts'
import { DisclosureBody, DISCLOSURE_TITLE } from './LocationDisclosure'
import { hasSeenDisclosure, markDisclosureSeen, readLocationPermission } from './location'
import { buildSosMessage, buildSosUris, detectPlatform, getFix, loadLastFix, openUri, saveLastFix, type Fix } from './sos'

/** A tap only opens the sheet. The messages app opens after this pause, so a stray tap can be cancelled; the person still presses send there. */
const HOLD_MS = 3000

/** `undefined`: still looking. `null`: no location. */
type Result = { fix: Fix; fresh: boolean } | null | undefined

const call112 = 'btn-secondary w-full'

export function SosSheet({ onClose }: { onClose: () => void }) {
  const { user } = useAuth()
  const { senderName, contacts } = useEmergencyContacts()
  const [result, setResult] = useState<Result>(undefined)
  const [held, setHeld] = useState(false)
  const [disclosure, setDisclosure] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const opened = useRef(false)
  const hasContacts = contacts.length > 0

  function locate() {
    void getFix().then((fix) => {
      if (fix) saveLastFix(fix)
      const last = loadLastFix()
      // The first answer wins: "Send without location" may have been tapped while the GPS was still working.
      setResult((current) => (current !== undefined ? current : fix ? { fix, fresh: true } : last ? { fix: last, fresh: false } : null))
    })
  }

  useEffect(() => {
    if (!hasContacts) return
    const timer = setTimeout(() => setHeld(true), HOLD_MS)
    let live = true
    void readLocationPermission().then((permission) => {
      if (!live) return
      if (permission === 'denied') {
        setBlocked(true)
        setResult(null)
      } else if (permission !== 'granted' && !hasSeenDisclosure()) setDisclosure(true)
      else locate()
    })
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [hasContacts])

  const text = buildSosMessage(senderName || user?.name?.split(' ')[0] || '', result ?? null)
  const uris = buildSosUris(contacts, text, detectPlatform())
  const ready = hasContacts && held && result !== undefined

  useEffect(() => {
    if (!ready || opened.current) return
    opened.current = true
    openUri(uris.sms)
  }, [ready, uris.sms])

  if (!hasContacts) {
    return (
      <Dialog title="SOS" onClose={onClose}>
        <p>You have not added emergency contacts yet. With contacts, SOS puts your location in a message to them.</p>
        <div className="mt-4 flex flex-col gap-2">
          <a href="tel:112" className="btn w-full">Call 112</a>
          <Link to="/settings" className="btn-secondary w-full" onClick={onClose}>Add emergency contacts</Link>
          <button type="button" className="btn-secondary w-full" onClick={onClose}>Close</button>
        </div>
      </Dialog>
    )
  }

  if (disclosure) {
    return (
      <Dialog title={DISCLOSURE_TITLE} onClose={onClose}>
        <DisclosureBody
          onContinue={() => {
            markDisclosureSeen()
            setDisclosure(false)
            locate()
          }}
          onCancel={() => {
            setDisclosure(false)
            setResult(null)
            setHeld(true)
          }}
        />
      </Dialog>
    )
  }

  return (
    <Dialog title="SOS" onClose={onClose}>
      {blocked && <p className="mb-2 rounded-2xl bg-warn-soft p-3 text-sm font-medium">Location is blocked for Saathi, so your message goes without it. Turn location on in your phone settings to include it next time.</p>}
      {ready ? (
        <p role="status">Your messages app should open now with the message ready for {contacts.map((c) => c.name).join(', ')}. Press send there.</p>
      ) : (
        <p role="status">Getting your location… Your messages app opens in a moment with the message ready. Tap Cancel if you pressed SOS by mistake.</p>
      )}
      <div className="mt-4 flex flex-col gap-2">
        {ready ? (
          <>
            <button type="button" className="btn w-full" onClick={() => openUri(uris.sms)}>Open messages again</button>
            <button type="button" className="btn-secondary w-full" onClick={() => openUri(uris.whatsapp)}>Send on WhatsApp</button>
          </>
        ) : (
          <button type="button" className="btn w-full" onClick={() => (setResult(null), setHeld(true))}>Send without location</button>
        )}
        <a href="tel:112" className={call112}>Call 112</a>
        <button type="button" className="btn-secondary w-full" onClick={onClose}>{ready ? 'Close' : 'Cancel'}</button>
      </div>
    </Dialog>
  )
}

/**
 * The SOS button for a top bar. It reads the emergency contacts from this phone and not from the account, so it works while
 * the API sleeps. Guests see it only after adding contacts; a logged-in person (or one whose session is still being checked) always does.
 */
export default function SosButton({ className = '' }: { className?: string }) {
  const { user } = useAuth()
  const { contacts } = useEmergencyContacts()
  const [open, setOpen] = useState(false)
  if (!user && contacts.length === 0 && !getRefreshToken()) return null
  return (
    <>
      <button
        type="button"
        aria-label="SOS emergency"
        className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border-2 border-danger px-3 text-sm font-extrabold tracking-wide text-danger hover:bg-surface-muted ${className}`}
        onClick={() => setOpen(true)}
      >
        SOS
      </button>
      {open && <SosSheet onClose={() => setOpen(false)} />}
    </>
  )
}
