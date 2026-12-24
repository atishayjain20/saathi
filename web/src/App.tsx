import { Link, Navigate, Outlet, Route, Routes, useMatch } from 'react-router-dom'
import { useAuth } from './auth'
import { RealtimeProvider, useRealtime } from './realtime'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Profile from './pages/Profile'
import Verify from './pages/Verify'
import Home from './pages/Home'
import AdminLayout from './pages/admin/AdminLayout'
import Verifications from './pages/admin/Verifications'
import Reports from './pages/admin/Reports'
import AuditLog from './pages/admin/AuditLog'
import Banned from './pages/admin/Banned'
import NewTrip from './pages/trips/NewTrip'
import MyTrips from './pages/trips/MyTrips'
import Search from './pages/trips/Search'
import Requests from './pages/requests/Requests'
import Chat from './pages/requests/Chat'
import Notifications from './pages/Notifications'
import Settings from './pages/Settings'
import { Privacy, Terms } from './pages/Legal'

function NotificationsBell({ className }: { className: string }) {
  const unread = useRealtime().notifications?.unreadCount ?? 0
  return (
    <Link to="/notifications" className={`${className} min-w-11 justify-center`} aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
      </svg>
      {unread > 0 && <span aria-hidden="true" className="ml-1 rounded-full bg-badge px-1.5 text-sm text-white">{unread}</span>}
    </Link>
  )
}

const TAB_ICONS = {
  home: <path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" />,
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
        className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-bold sm:min-h-11 sm:flex-row sm:gap-2 sm:rounded-full sm:px-3 sm:text-sm ${active ? 'text-link sm:bg-primary-soft' : 'text-muted hover:text-link'}`}
      >
        <span className={`relative flex items-center justify-center rounded-full px-4 py-0.5 sm:px-0 sm:py-0 ${active ? 'bg-primary-soft sm:bg-transparent' : ''}`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{TAB_ICONS[icon]}</svg>
          {badge > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-1 min-w-5 rounded-full bg-badge px-1 text-center text-xs font-bold leading-5 text-white sm:-right-2">{badge}</span>}
        </span>
        {label}
      </Link>
    </li>
  )
}

function Layout() {
  const { user, signOut } = useAuth()
  // A chat fills the screen between the header and the tab bar, and only its message list scrolls.
  // `relative` so that sr-only text (absolutely positioned) is clipped with the rest instead of stretching the page.
  const onChat = useMatch('/chat/:requestId') !== null
  const unreadChats = useRealtime().notifications?.unreadCount ?? 0 // every notification is chat activity, so this is the same count as the bell
  const navLink = 'inline-flex min-h-11 items-center px-1 text-sm font-medium text-link underline-offset-4 sm:px-2 hover:underline'
  return (
    <div className={onChat ? 'relative flex h-screen flex-col overflow-hidden supports-[height:100dvh]:h-dvh' : undefined}>
      <header className="shrink-0 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-x-2 px-4 sm:max-w-4xl">
          <Link to="/" className="inline-flex min-h-11 items-center bg-linear-to-r from-pop-from to-pop-to dark:from-link dark:to-primary bg-clip-text text-xl font-extrabold sm:text-2xl tracking-tight text-transparent">
            Saathi
          </Link>
          {user && (
            <nav aria-label="Main" className="flex items-center sm:flex-wrap">
              {/* A bottom tab bar on a phone, a row in the header from sm up. */}
              <ul className="fixed inset-x-0 bottom-0 z-40 grid auto-cols-fr grid-flow-col border-t border-line bg-surface sm:static sm:flex sm:border-0">
                <Tab to="/home" label="Home" icon="home" />
                {user.profileComplete && <Tab to="/search" label="Find" icon="find" />}
                {user.profileComplete && <Tab to="/requests" label="Chats" icon="chats" current={onChat} badge={unreadChats} />}
                <Tab to="/profile" label="Profile" icon="profile" />
              </ul>
              <Link to="/verify" className={navLink}>ID check</Link>
              <Link to="/settings" className={navLink}>Settings</Link>
              {user.profileComplete && <NotificationsBell className={navLink} />}
              {user.role === 'ADMIN' && <Link to="/admin/verifications" className={navLink}>Admin</Link>}
              <button type="button" onClick={signOut} className={navLink}>Log out</button>
            </nav>
          )}
        </div>
      </header>
      <main className={`mx-auto max-w-xl overflow-x-clip px-4 ${onChat ? 'flex min-h-0 w-full flex-1 flex-col pb-16 pt-2 sm:py-4' : 'py-4 sm:py-6'}`}>
        <Outlet />
      </main>
      {/* On a phone the fixed tab bar sits over the bottom 57px of the page, so a signed-in footer needs room above it. */}
      <footer className={`shrink-0 border-t border-line ${user ? 'pb-16 sm:pb-0' : ''} ${onChat ? 'max-sm:hidden' : ''}`}>
        <nav aria-label="Legal" className="mx-auto flex max-w-xl gap-4 px-4">
          <Link to="/privacy" className="inline-flex min-h-11 items-center text-muted underline">Privacy Policy</Link>
          <Link to="/terms" className="inline-flex min-h-11 items-center text-muted underline">Terms</Link>
        </nav>
      </footer>
    </div>
  )
}

function RequireLogin() {
  const { user, ready, unreachable, retry } = useAuth()
  if (!ready) return <p role="status">Loading…</p>
  if (unreachable && !user) {
    return (
      <div role="alert" className="space-y-3">
        <p className="font-medium">Could not reach Saathi. Check your connection and try again.</p>
        <button type="button" className="btn" onClick={retry}>Try again</button>
      </div>
    )
  }
  return user ? <Outlet /> : <Navigate to="/login" replace />
}

function RequireAdmin() {
  const { user } = useAuth()
  return user?.role === 'ADMIN' ? <Outlet /> : <Navigate to="/home" replace />
}

function RequireCompleteProfile() {
  const { user } = useAuth()
  return user?.profileComplete ? <Outlet /> : <Navigate to="/profile" replace />
}

export function AppRoutes() {
  return (
    <RealtimeProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route element={<RequireLogin />}>
            <Route path="/profile" element={<Profile />} />
            <Route path="/settings" element={<Settings />} />
            <Route element={<RequireCompleteProfile />}>
              <Route path="/home" element={<Home />} />
              <Route path="/verify" element={<Verify />} />
              <Route path="/trips" element={<MyTrips />} />
              <Route path="/trips/new" element={<NewTrip />} />
              <Route path="/search" element={<Search />} />
              <Route path="/requests" element={<Requests />} />
              <Route path="/chat/:requestId" element={<Chat />} />
              <Route path="/notifications" element={<Notifications />} />
            </Route>
            <Route element={<RequireAdmin />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<Navigate to="verifications" replace />} />
                <Route path="verifications" element={<Verifications />} />
                <Route path="reports" element={<Reports />} />
                <Route path="banned" element={<Banned />} />
                <Route path="audit-log" element={<AuditLog />} />
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </RealtimeProvider>
  )
}
