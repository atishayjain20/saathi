import { Link, useLocation } from 'react-router-dom'
import { DestinationPhoto, PopularPlaces } from '../destinations'
import { WOMEN_ONLY_TRIP_PATH } from '../labels'

const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', className: 'size-6', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const steps = [
  ['Share your route', 'Tell us where you are going and when. Other solo travellers going to the same place on the same dates appear, wherever they start from.', <path key="a" d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />],
  ['Meet verified people', 'Everyone uploads a government ID, and we check it by hand before they can like other travellers.', <g key="b"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></g>],
  ['You stay in control', 'Chat opens only after you match. Your phone number stays private until you choose to share it.', <g key="c"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></g>],
] as const

export default function Landing() {
  // Set by the account-deleted flow in Settings.
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  return (
    <div className="space-y-10">
      {notice && <p role="status" className="rounded-2xl bg-primary-soft p-4 font-medium">{notice}</p>}
      <DestinationPhoto city="Jaipur" eager className="-mx-5 flex min-h-120 flex-col justify-end px-5 pb-6 pt-24 md:mx-0 md:rounded-3xl md:px-10 md:pb-10">
        <h1 className="max-w-xl text-4xl leading-10 font-extrabold tracking-tight">Find a verified solo travel companion on your route</h1>
        <p className="mt-3 max-w-xl text-base">
          Going from Jaipur to Manali on your own? Saathi connects you with other solo travellers making the same
          trip, so you do not have to travel alone.
        </p>
        <div className="mt-5 flex max-w-xl flex-col gap-2 md:flex-row md:items-center">
          <Link to="/trips/new" className="btn bg-white text-[#17211f] hover:bg-white/90">Plan a trip</Link>
          <Link to="/browse" className="inline-flex min-h-13 items-center justify-center rounded-full px-6 font-bold text-white underline underline-offset-4 hover:bg-white/10">See who's going</Link>
          <Link to="/login" className="inline-flex min-h-13 items-center justify-center rounded-full px-6 font-bold text-white underline underline-offset-4 hover:bg-white/10">Log in</Link>
        </div>
      </DestinationPhoto>
      <section aria-labelledby="women" className="space-y-3 rounded-3xl bg-primary-soft p-6">
        <h2 id="women" className="text-xl font-bold">Travel with women only</h2>
        <p>
          Women can post a trip marked Women only. Only women see it and can like it, and the travellers shown for
          that trip are women too. Every member who can like has a hand-checked ID.
        </p>
        <Link to={WOMEN_ONLY_TRIP_PATH} className="btn w-full md:w-fit">Post a women-only trip</Link>
      </section>
      <section aria-labelledby="how">
        <h2 id="how" className="text-xl font-bold">How it works</h2>
        <ul className="mt-4 space-y-5 md:grid md:grid-cols-3 md:gap-6 md:space-y-0">
          {steps.map(([title, text, icon]) => (
            <li key={title} className="flex gap-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary-soft text-link"><svg {...ICON}>{icon}</svg></span>
              <div>
                <h3 className="text-[1.0625rem] leading-snug font-bold">{title}</h3>
                <p className="mt-0.5 text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <PopularPlaces heading="Where to?" />
      <section className="space-y-3 rounded-3xl bg-surface p-6 text-center">
        <h2 className="text-xl font-bold">Ready when you are</h2>
        <Link to="/trips/new" className="btn">Plan a trip</Link>
        <p className="text-sm text-muted">Saathi is free and for people aged 18 and over.</p>
      </section>
    </div>
  )
}
