import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, Outlet, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { useAuth } from './auth'
import { loadGuestTrips, syncGuestTrips, type SyncResult } from './guestTrips'
import { onPushTap, syncPush } from './push'
import { RealtimeProvider, useRealtime } from './realtime'
import LivePage from './safety/LivePage'
import { LiveSharesProvider } from './safety/LiveSharesProvider'
import SosButton from './safety/SosButton'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Profile from './pages/Profile'
import Me from './pages/Me'
import Verify from './pages/Verify'
import Home from './pages/Home'
import AdminLayout from './pages/admin/AdminLayout'
import Verifications from './pages/admin/Verifications'
import Reports from './pages/admin/Reports'
import Reviews from './pages/admin/Reviews'
import AuditLog from './pages/admin/AuditLog'
import Banned from './pages/admin/Banned'
import NewTrip from './pages/trips/NewTrip'
import MyTrips from './pages/trips/MyTrips'
import Search from './pages/trips/Search'
import { BrowsePage } from './pages/trips/Browse'
import SharedTrip from './pages/trips/SharedTrip'
import Requests from './pages/requests/Requests'
import Chat from './pages/requests/Chat'
import GroupChat from './pages/groups/GroupChat'
import Notifications from './pages/Notifications'
import Settings from './pages/Settings'
import { Privacy, Terms } from './pages/Legal'
import { CloseButton, Loading } from './components'

const ICON = { 'aria-hidden': true, viewBox: '0 0 24 24', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', stroke: 'currentColor' } as const

function NotificationsBell() {
  const unread = useRealtime().notifications?.unreadCount ?? 0
  return (
    <Link to="/notifications" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-2 text-ink hover:bg-surface-muted" aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}>
      <svg {...ICON} className="size-6" fill="none">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
      </svg>
      {unread > 0 && <span aria-hidden="true" className="ml-1 min-w-5 rounded-full bg-badge px-1.5 text-center text-xs font-bold leading-5 text-white">{unread}</span>}
    </Link>
  )
}

const TAB_ICONS = {
  home: <path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" />,
  trips: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" /></>,
  find: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5" /></>,
  chats: <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  profile: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>,
}

/** `current` marks a tab as current for a page that belongs to it but is not at its path (a chat belongs to Chats). `badge` is an unread count. */
function Tab({ to, label, icon, current, badge = 0 }: { to: string; label: string; icon: keyof typeof TAB_ICONS; current?: boolean; badge?: number }) {
  const onOwnPage = useMatch({ path: to, end: false }) !== null
  const active = onOwnPage || current
  return (
    <li className="contents">
      <Link
        to={to}
        aria-current={onOwnPage ? 'page' : current ? 'true' : undefined}
        aria-label={badge > 0 ? `${label}, ${badge} unread` : undefined}
        className={`relative flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-semibold md:min-h-11 md:flex-row md:gap-2 md:rounded-full md:px-4 md:text-sm ${active ? 'text-ink md:bg-primary-soft' : 'text-muted hover:text-ink'}`}
      >
        {/* A dot as well as colour, so the current tab does not rely on colour alone. */}
        {active && <span aria-hidden="true" className="absolute top-1.5 size-1 rounded-full bg-primary md:hidden" />}
        <span className={`relative flex items-center justify-center ${active ? 'text-primary' : ''}`}>
          <svg {...ICON} className="size-6.5" fill={active ? 'currentColor' : 'none'} fillOpacity={active ? 0.25 : undefined}>{TAB_ICONS[icon]}</svg>
          {badge > 0 && <span aria-hidden="true" className="absolute -right-2.5 -top-1 min-w-5 rounded-full bg-badge px-1 text-center text-xs font-bold leading-5 text-white">{badge}</span>}
        </span>
        {label}
      </Link>
    </li>
  )
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Moves trips a guest saved on this device into the account once the profile is complete (docs/guest-mode-plan.md section 6). */
function GuestTripSync() {
  const { user } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [run, setRun] = useState<{ key: string; total: number; result: SyncResult | null; dismissed: boolean } | null>(null)
  const userId = user?.id
  const ready = !!user?.profileComplete
  const key = `${userId}:${attempt}`

  // Keyed on the user and the retry count, not on the guest trips: a sync removes trips, and that must not start another sync.
  useEffect(() => {
    const total = loadGuestTrips().length
    if (!userId || !ready || total === 0) return
    let stale = false
    queueMicrotask(() => !stale && setRun({ key, total, result: null, dismissed: false }))
    syncGuestTrips().then((result) => !stale && setRun({ key, total, result, dismissed: false }))
    return () => {
      stale = true
    }
  }, [userId, ready, key])

  if (!run || run.key !== key || run.dismissed) return null
  const dismiss = () => setRun({ ...run, dismissed: true })
  const { result } = run
  if (!result) return <p role="status" className="mb-4 rounded-2xl bg-primary-soft p-4 font-medium">Adding your {plural(run.total, 'saved trip')} to your account…</p>

  const { added, alreadyThere, expired, failed, error } = result
  const reasons = [...new Set(failed.map((f) => f.message.replace(/\.$/, '')))].join('. ')
  const problem = error
    ? 'We could not add your saved trips yet. They are still saved on this phone.'
    : failed.length > 0
      ? `${added} added. ${failed.length} could not be added: ${reasons}. They are still saved on this phone.`
      : null
  const good = [
    added > 0 && `Added ${plural(added, 'trip')} to your account.`,
    alreadyThere > 0 && `${alreadyThere} ${alreadyThere === 1 ? 'was' : 'were'} already there.`,
    expired > 0 && `${expired} had already started, so ${expired === 1 ? 'it was' : 'they were'} not added.`,
  ].filter(Boolean).join(' ')
  if (!problem && !good) return null
  return (
    <div role={problem ? 'alert' : 'status'} className={`mb-4 rounded-2xl p-4 ${problem ? 'border border-warn-line bg-warn-soft' : 'bg-primary-soft'}`}>
      <div className="flex items-start gap-2">
        <p className="grow pt-2.5 font-medium">{problem ?? good}</p>
        <CloseButton label="Close" onClick={dismiss} className="-mr-2 -mt-2" />
      </div>
      <div className="flex flex-wrap gap-x-4">
        {problem && <button type="button" className="min-h-11 font-bold text-link underline" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
        {!error && <Link to="/trips" className="inline-flex min-h-11 items-center font-bold text-link underline">See my trips</Link>}
      </div>
    </div>
  )
}

// Pages that use the full 1040px width; every other page is a narrower column.
const WIDE_PAGES = ['/', '/home', '/trips']

function Layout() {
  const { user, ready } = useAuth()
  const { pathname } = useLocation()
  const userId = user?.id
  useEffect(() => {
    if (userId) syncPush().catch(() => {}) // quiet: push is best effort
  }, [userId])
  const navigate = useNavigate()
  useEffect(() => onPushTap(navigate), [navigate]) // Android app: a tap on a notification opens its page
  // A chat (1:1 or a group) fills the screen between the top bar and the message box, and only its message list scrolls.
  // `relative` so that sr-only text (absolutely positioned) is clipped with the rest instead of stretching the page.
  const onMatchChat = useMatch('/chat/:requestId') !== null
  const onGroupChat = useMatch('/groups/:tripId') !== null
  const onChat = onMatchChat || onGroupChat
  const { notifications, groups } = useRealtime()
  // 1:1 unread (every notification is chat activity, so this is the bell's count), plus group unread, plus the join requests waiting for me as host.
  const unreadChats = (notifications?.unreadCount ?? 0) + (groups ?? []).reduce((sum, group) => sum + group.unreadCount + (group.isHost ? group.pendingCount : 0), 0)
  // The profile hub and the pages under it all belong to the Profile tab.
  const onProfileArea = ['/me', '/profile', '/verify', '/settings'].includes(pathname)
  // Landing and Login stand alone for a guest; a signed-in visitor on the landing page still needs the tabs.
  const showTabs = ready && pathname !== '/login' && (pathname !== '/' || !!user)
  const showFooter = ['/', '/login', '/privacy', '/terms'].includes(pathname)
  const complete = !user || user.profileComplete // a guest sees every tab; a new member only Home and Profile until the profile is done
  return (
    <div className={onChat ? 'relative flex h-screen flex-col overflow-hidden supports-[height:100dvh]:h-dvh' : 'min-h-screen'}>
      <header className={`sticky top-0 z-30 shrink-0 bg-canvas ${onChat ? 'max-md:hidden' : ''}`}>
        <div className="mx-auto flex h-14 max-w-[1040px] items-center justify-between gap-2 px-5 md:h-16">
          <Link to="/" className="inline-flex min-h-11 items-center text-[1.375rem] font-extrabold tracking-tight text-ink">Saathi</Link>
          <div className="flex items-center gap-2">
            {showTabs && (
              <nav aria-label="Main">
                {/* A bottom tab bar on a phone, a row in the header from 768px up. */}
                <ul className={`fixed inset-x-0 bottom-0 z-40 grid auto-cols-fr grid-flow-col border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:static md:flex md:gap-1 md:border-0 md:bg-transparent md:pb-0 ${onChat ? 'max-md:hidden' : ''}`}>
                  <Tab to="/home" label="Home" icon="home" />
                  {complete && <Tab to="/trips" label="Trips" icon="trips" />}
                  {complete && <Tab to="/search" label="Find" icon="find" />}
                  {complete && <Tab to="/requests" label="Chats" icon="chats" current={onChat} badge={unreadChats} />}
                  {user ? <Tab to="/me" label="Profile" icon="profile" current={onProfileArea} /> : <Tab to="/login" label="Log in" icon="profile" />}
                </ul>
              </nav>
            )}
            <SosButton />
            {user?.profileComplete && <NotificationsBell />}
          </div>
        </div>
      </header>
      <main className={`mx-auto w-full overflow-x-clip px-5 ${WIDE_PAGES.includes(pathname) ? 'max-w-[1040px]' : 'max-w-xl'} ${onChat ? 'flex min-h-0 flex-1 flex-col pb-0 pt-0 md:pb-4' : `pt-2 md:pt-4 ${showTabs ? 'pb-24 md:pb-8' : 'pb-8'}`}`}>
        <GuestTripSync />
        <Outlet />
      </main>
      {showFooter && (
        <footer className="shrink-0 border-t border-line">
          <nav aria-label="Legal" className="mx-auto flex max-w-[1040px] gap-4 px-5">
            <Link to="/privacy" className="inline-flex min-h-11 items-center text-sm text-muted underline">Privacy Policy</Link>
            <Link to="/terms" className="inline-flex min-h-11 items-center text-sm text-muted underline">Terms</Link>
          </nav>
        </footer>
      )}
    </div>
  )
}

/** What the gates show while the session is checked, or when a stored session cannot be checked. Null means the visitor can pass. */
function useGateView(): ReactNode {
  const { user, ready, unreachable, retry } = useAuth()
  if (!ready) return <Loading rows={2} />
  if (unreachable && !user) {
    return (
      <div role="alert" className="space-y-3">
        <p className="font-medium">Could not reach Saathi. Check your connection and try again.</p>
        <button type="button" className="btn" onClick={retry}>Try again</button>
      </div>
    )
  }
  return null
}

/** Pages a visitor can use without logging in. A signed-in person still needs a complete profile. */
function AllowGuest() {
  const { user, sessionEnded } = useAuth()
  const wait = useGateView()
  if (wait) return wait
  // A session that ended against the person's will (expired, suspended) shows the login page and its notice once, as before.
  if (!user && sessionEnded) return <Navigate to="/login" replace />
  return user && !user.profileComplete ? <Navigate to="/profile" replace /> : <Outlet />
}

function RequireLogin() {
  const { user, loggedOut } = useAuth()
  const location = useLocation()
  const wait = useGateView()
  if (wait) return wait
  // `from` brings the person back to the page they were trying to open; after a deliberate log out there is none.
  return user ? <Outlet /> : <Navigate to="/login" replace state={loggedOut ? undefined : { from: location.pathname + location.search }} />
}

function RequireAdmin() {
  const { user } = useAuth()
  return user?.role === 'ADMIN' ? <Outlet /> : <Navigate to="/home" replace />
}

function RequireCompleteProfile() {
  const { user } = useAuth()
  return user?.profileComplete ? <Outlet /> : <Navigate to="/profile" replace />
}

// The installed app always starts at "/": a signed-in user goes straight to Home, a guest sees the landing page.
function LandingOrHome() {
  const { user, ready } = useAuth()
  const location = useLocation()
  const notice = (location.state as { notice?: string } | null)?.notice
  if (!ready) return <Loading rows={2} />
  // A link shared on WhatsApp (/#trip=<token>) shows that trip to everyone, signed in or not.
  if (location.hash.startsWith('#trip=')) return <SharedTrip />
  // Account deletion lands here with a notice while the session is still ending: keep the landing page and its notice.
  return user && !notice ? <Navigate to="/home" replace /> : <Landing />
}

export function AppRoutes() {
  return (
    <RealtimeProvider>
      <LiveSharesProvider>
        <Routes>
          {/* A family member opens this from a link: no login, no app header. */}
          <Route path="/live" element={<LivePage />} />
          <Route element={<Layout />}>
            <Route path="/" element={<LandingOrHome />} />
            <Route path="/login" element={<Login />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route element={<AllowGuest />}>
              <Route path="/home" element={<Home />} />
              <Route path="/trips" element={<MyTrips />} />
              <Route path="/trips/new" element={<NewTrip />} />
              <Route path="/browse" element={<BrowsePage />} />
            </Route>
            <Route element={<RequireLogin />}>
              <Route path="/me" element={<Me />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/settings" element={<Settings />} />
              <Route element={<RequireCompleteProfile />}>
                <Route path="/verify" element={<Verify />} />
                <Route path="/search" element={<Search />} />
                <Route path="/requests" element={<Requests />} />
                <Route path="/chat/:requestId" element={<Chat />} />
                <Route path="/groups/:tripId" element={<GroupChat />} />
                <Route path="/notifications" element={<Notifications />} />
              </Route>
              <Route element={<RequireAdmin />}>
                <Route path="/admin" element={<AdminLayout />}>
                  <Route index element={<Navigate to="verifications" replace />} />
                  <Route path="verifications" element={<Verifications />} />
                  <Route path="reports" element={<Reports />} />
                  <Route path="reviews" element={<Reviews />} />
                  <Route path="banned" element={<Banned />} />
                  <Route path="audit-log" element={<AuditLog />} />
                </Route>
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </LiveSharesProvider>
    </RealtimeProvider>
  )
}
