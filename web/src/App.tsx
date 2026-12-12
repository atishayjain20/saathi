import { Link, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Profile from './pages/Profile'
import Verify from './pages/Verify'
import Home from './pages/Home'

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
              <Link to="/profile" className={navLink}>Profile</Link>
              <Link to="/verify" className={navLink}>ID check</Link>
              <button type="button" onClick={signOut} className={navLink}>Log out</button>
            </nav>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-6">
        <Outlet />
      </main>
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

function RequireCompleteProfile() {
  const { user } = useAuth()
  return user?.profileComplete ? <Outlet /> : <Navigate to="/profile" replace />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route element={<RequireLogin />}>
          <Route path="/profile" element={<Profile />} />
          <Route element={<RequireCompleteProfile />}>
            <Route path="/home" element={<Home />} />
            <Route path="/verify" element={<Verify />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
