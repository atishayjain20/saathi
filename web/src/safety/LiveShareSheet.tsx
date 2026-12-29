import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessages } from '../api'
import { useAuth } from '../auth'
import { Dialog, ErrorList } from '../components'
import { formatTime } from '../dates'
import { useEmergencyContacts } from './contacts'
import { DisclosureBody, DISCLOSURE_TITLE } from './LocationDisclosure'
import { DURATIONS, familyLink, type Duration, type StoredShare } from './liveShares'
import { shareFor, useLiveShares, type ShareTarget } from './LiveSharesProvider'
import { markDisclosureSeen, nativeAvailable, needsDisclosure, requestLocationPermission } from './location'
import { buildSosUris, detectPlatform, openUri } from './sos'

const START_TIMEOUT_MS = 70_000
const BLOCKED = 'Location is blocked for Saathi. Allow it in your browser or phone settings, then try again.'
const FAILED = 'Could not start sharing. Use SOS to send your location by SMS.'

const WHO: Record<ShareTarget['audience'], (label: string) => string> = {
  MATCH: (label) => `${label} will see where you are on a map.`,
  GROUP: (label) => `The people in ${label} will see where you are on a map.`,
  LINK: () => 'Anyone who has the link will see where you are on a map, with your first name only.',
}

type Stage = 'choose' | 'disclosure' | 'starting' | 'done'

/** Start sharing live location: pick the time, see the disclosure if it is the first time, then share. For a family link it ends with the link to send. */
export default function LiveShareSheet({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const { user } = useAuth()
  const { shares, start } = useLiveShares()
  const contacts = useEmergencyContacts()
  const existing = shareFor(shares, target)
  const [stage, setStage] = useState<Stage>(existing && target.audience === 'LINK' && existing.linkToken ? 'done' : 'choose')
  const [hours, setHours] = useState<Duration>(1)
  const [errors, setErrors] = useState<string[]>([])
  const [started, setStarted] = useState<StoredShare | null>(existing ?? null)
  const [copyNote, setCopyNote] = useState('')
  const controller = useRef<AbortController>(null)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false // StrictMode runs the cleanup once before the first real use
    return () => {
      closed.current = true
      controller.current?.abort()
    }
  }, [])

  async function go() {
    setStage('starting')
    setErrors([])
    if ((await requestLocationPermission()) === 'denied') {
      setErrors([BLOCKED])
      return setStage('choose')
    }
    if (closed.current) return // closed while the permission prompt was open: do not share
    const abort = new AbortController()
    controller.current = abort
    const timer = setTimeout(() => abort.abort(), START_TIMEOUT_MS)
    try {
      const share = await start(target, hours, abort.signal)
      if (closed.current) return // closed while starting: do not close another dialog the user opened since
      // A match or group share has nothing more to show: the banner confirms it. Only the family link stays open, to copy and send.
      if (target.audience !== 'LINK') return onClose()
      setStarted(share)
      setStage('done')
    } catch (error) {
      // A refusal from the server (for example "up to 3 at a time") says why; anything else is a network or server problem.
      setErrors(error instanceof ApiError && error.status >= 400 && error.status < 500 && error.messages.length > 0 ? errorMessages(error) : [FAILED])
      setStage('choose')
    } finally {
      clearTimeout(timer)
    }
  }

  async function begin() {
    setErrors([])
    if (await needsDisclosure()) setStage('disclosure')
    else await go()
  }

  const link = started?.linkToken ? familyLink(started.linkToken) : null
  const message = started && link ? `${user?.name?.split(' ')[0] || contacts.senderName || 'Someone'} is sharing live location on Saathi until ${formatTime(started.expiresAt)}: ${link}` : ''
  const uris = buildSosUris(contacts.contacts, message, detectPlatform())

  async function copy() {
    try {
      await navigator.clipboard.writeText(link!)
      setCopyNote('Copied')
    } catch {
      setCopyNote('Could not copy. Select the link and copy it by hand.')
    }
  }

  const close = () => {
    closed.current = true
    controller.current?.abort()
    onClose()
  }

  return (
    <Dialog title={stage === 'disclosure' ? DISCLOSURE_TITLE : 'Share live location'} onClose={close}>
      {stage === 'disclosure' && (
        <DisclosureBody
          onContinue={() => {
            markDisclosureSeen()
            void go()
          }}
          onCancel={close}
        />
      )}
      {stage === 'choose' && (
        <>
          <p>{WHO[target.audience](target.label)}</p>
          <fieldset className="mt-3">
            <legend className="label">Share for</legend>
            <div className="flex flex-wrap gap-2">
              {DURATIONS.map((value) => (
                <label key={value} className="choice px-5 font-semibold">
                  <input type="radio" name="duration" className="sr-only" checked={hours === value} onChange={() => setHours(value)} />
                  {value} {value === 1 ? 'hour' : 'hours'}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="hint">
            {nativeAvailable()
              ? 'Keeps sharing when Saathi is in the background or your screen is off.'
              : 'Shares only while this page is open. It pauses when you switch apps or lock your phone.'}
          </p>
          <p className="hint">You can stop at any time. Only your latest location is kept, and it is deleted shortly after sharing ends.</p>
          <ErrorList messages={errors} />
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={begin}>Start sharing</button>
            <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
          </div>
        </>
      )}
      {stage === 'starting' && (
        <>
          <p role="status">Starting… this can take up to a minute if Saathi was asleep.</p>
          <button type="button" className="btn-secondary mt-4" onClick={close}>Cancel</button>
        </>
      )}
      {stage === 'done' && started && (
        <>
          <p role="status" className="font-medium">
            Your family link is on until {formatTime(started.expiresAt)}.
          </p>
          {link && (
            <>
              <p className="mt-3 break-all rounded-2xl bg-surface-muted p-3 text-sm select-all">{link}</p>
              <p className="hint">Anyone who has this link can see your location until sharing ends. Send it only to people you trust.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={copy}>Copy link</button>
                {contacts.contacts.length > 0 && (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => openUri(uris.sms)}>Send by SMS to my emergency contacts</button>
                )}
                <button type="button" className="btn-secondary btn-sm" onClick={() => openUri(uris.whatsapp)}>Send on WhatsApp</button>
              </div>
              {copyNote && <p role="status" className="hint">{copyNote}</p>}
            </>
          )}
          <button type="button" className="btn mt-4 w-full" autoFocus onClick={onClose}>Close</button>
        </>
      )}
    </Dialog>
  )
}
