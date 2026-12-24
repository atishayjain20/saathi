import { Link, useLocation } from 'react-router-dom'

const steps = [
  ['Share your route', 'Tell us where you are going and when. Other solo travellers going to the same place on the same dates appear, wherever they start from.'],
  ['Meet verified people', 'Everyone uploads a government ID, and we check it by hand before they can like other travellers.'],
  ['You stay in control', 'Chat opens only after you match. Your phone number stays private until you choose to share it.'],
]

export default function Landing() {
  // Set by the account-deleted flow in Settings.
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  return (
    <div className="space-y-8">
      {notice && <p role="status" className="card font-medium">{notice}</p>}
      <section>
        <h1 className="text-3xl font-bold leading-tight">Find a verified solo travel companion on your route</h1>
        <p className="mt-3 text-lg text-stone-700">
          Going from Jaipur to Manali on your own? Saathi connects you with other solo travellers making the same
          trip, so you do not have to travel alone.
        </p>
        <Link to="/login" className="btn mt-5 w-full sm:w-auto">Get started</Link>
      </section>
      <section aria-labelledby="how">
        <h2 id="how" className="text-xl font-semibold">How it works</h2>
        <ul className="mt-3 space-y-3">
          {steps.map(([title, text]) => (
            <li key={title} className="card">
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 text-stone-700">{text}</p>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-sm text-stone-600">Saathi is free and for people aged 18 and over.</p>
    </div>
  )
}
