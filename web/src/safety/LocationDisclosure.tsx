import { Dialog } from '../components'

export const DISCLOSURE_TITLE = 'Saathi uses your location'

/** The text Google Play requires before any location prompt. It sits inside a dialog the caller provides. */
export function DisclosureBody({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  return (
    <>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Live location:</strong> when you start sharing, Saathi sends your location to the people you choose (a match, your group, or anyone with your family link) for the time you pick: 1, 4 or 8 hours. In the Android app, sharing continues when Saathi is closed or not in use, until the time ends or you tap Stop. A notification shows while it is on.
        </li>
        <li>
          <strong>SOS:</strong> when you tap SOS, Saathi reads your location on this phone and puts it in a message for your emergency contacts. Saathi does not receive your SOS message.
        </li>
        <li>Saathi keeps only your latest location, hides it when sharing ends and deletes it shortly after. We never share it with advertisers.</li>
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn" autoFocus onClick={onContinue}>Continue</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Not now</button>
      </div>
    </>
  )
}

export default function LocationDisclosure({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  return (
    <Dialog title={DISCLOSURE_TITLE} onClose={onCancel}>
      <DisclosureBody onContinue={onContinue} onCancel={onCancel} />
    </Dialog>
  )
}
