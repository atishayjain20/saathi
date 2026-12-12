import { Link, Navigate, Outlet, Route, Routes } from 'react-router-dom'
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
      {unread > 0 && <span aria-hidden="true" className="ml-1 rounded-full bg-teal-800 px-1.5 text-sm text-white">{unread}</span>}
    </Link>
  )
}

function Layout() {
  const { user, signOut } = useAuth()
  const navLink = 'inline-flex min-h-11 items-center px-2 font-medium text-teal-800 underline-offset-4 hover:underline'
  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-x-2 px-4">
          <Link to="/" className="inline-flex min-h-11 items-center text-xl font-bold text-teal-800">
            Saathi
          </Link>
          {user && (
            <nav aria-label="Main" className="flex flex-wrap items-center">
              <Link to="/home" className={navLink}>Home</Link>
              {user.profileComplete && <Link to="/requests" className={navLink}>Requests</Link>}
              <Link to="/profile" className={navLink}>Profile</Link>
              <Link to="/verify" className={navLink}>ID check</Link>
              <Link to="/settings" className={navLink}>Settings</Link>
              {user.profileComplete && <NotificationsBell className={navLink} />}
              {user.role === 'ADMIN' && <Link to="/admin/verifications" className={navLink}>Admin</Link>}
              <button type="button" onClick={signOut} className={navLink}>Log out</button>
            </nav>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t border-stone-200">
        <nav aria-label="Legal" className="mx-auto flex max-w-xl gap-4 px-4">
          <Link to="/privacy" className="inline-flex min-h-11 items-center text-stone-700 underline">Privacy Policy</Link>
          <Link to="/terms" className="inline-flex min-h-11 items-center text-stone-700 underline">Terms</Link>
        </nav>
      </footer>
    </>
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
