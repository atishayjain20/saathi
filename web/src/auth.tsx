import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { clearGuestTrips } from './guestTrips'
import { forgetPushLocally, savedPushEndpoint } from './push'
import { clearContacts, clearContactsNotOwnedBy } from './safety/contacts'
import { endSharesOnDevice } from './safety/liveShares'
import { api, ApiError, clearTokens, getRefreshToken, saveTokens, setOnSessionExpired, type Tokens, type User } from './api'

interface Auth {
  user: User | null
  /** False until we know whether a stored session is still valid. */
  ready: boolean
  /** A stored session exists but the server could not be reached, so we do not know if it is still valid. */
  unreachable: boolean
  /** Why the user was signed out against their will, shown on the login page. */
  notice: string | null
  /** The session ended against the person's will and they have not seen the login page yet; guest pages then lead there first. */
  sessionEnded: boolean
  /** The person chose to log out and has not seen the login page yet; a protected page then must not remember where they were. */
  loggedOut: boolean
  acknowledgeSessionEnd: () => void
  retry: () => void
  signIn: (tokens: Tokens, user: User) => void
  signOut: () => void
  /** Forget the session on this device without telling the server (it already ended it, e.g. account deleted). */
  endSession: () => void
  setUser: (user: User) => void
}

const AuthContext = createContext<Auth | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(!getRefreshToken())
  const [unreachable, setUnreachable] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)
  const [loggedOut, setLoggedOut] = useState(false)
  const acknowledgeSessionEnd = useCallback(() => (setSessionEnded(false), setLoggedOut(false)), [])

  // No access token after a reload: /me gets a 401, the wrapper refreshes, then retries.
  const loadSession = useCallback(() => {
    api<User>('/me')
      .then(setUser)
      .catch((error) => {
        // Keep the stored tokens when the server is down: only a real 401/403 on refresh ends the session.
        if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) setUnreachable(true)
      })
      .finally(() => setReady(true))
  }, [])

  useEffect(() => {
    setOnSessionExpired((message) => {
      clearGuestTrips() // same reason as log out: the next person on this phone must not upload them
      setUser(null)
      setNotice(message ?? null)
      setSessionEnded(true)
    })
    if (getRefreshToken()) loadSession()
  }, [loadSession])

  const retry = useCallback(() => {
    setUnreachable(false)
    setReady(false)
    loadSession()
  }, [loadSession])

  const signIn = useCallback((tokens: Tokens, signedInUser: User) => {
    clearContactsNotOwnedBy(signedInUser.id) // the previous person's session may only have expired
    saveTokens(tokens)
    setNotice(null)
    setSessionEnded(false)
    setLoggedOut(false)
    setUser(signedInUser)
  }, [])

  // Trips still on the device did not reach this person's account; they must not show up for the next person on a shared phone.
  // Emergency contacts and live shares belong to this person on this phone: a deliberate log out and an account deletion remove
  // them; a session that only expired (setOnSessionExpired) keeps them, because SOS must still work then.
  const endSession = useCallback(() => {
    clearTokens()
    clearGuestTrips()
    endSharesOnDevice()
    clearContacts()
    setUser(null)
  }, [])

  const signOut = useCallback(() => {
    const refreshToken = getRefreshToken()
    const pushEndpoint = savedPushEndpoint() ?? undefined // read before it is forgotten; the server stops notifying this device
    setLoggedOut(true)
    endSession()
    forgetPushLocally()
    // Tell the server in the background; the user is already signed out here whatever it answers.
    if (refreshToken) api('/auth/logout', { method: 'POST', body: { refreshToken, pushEndpoint } }).catch(() => {})
  }, [endSession])

  const value = useMemo(
    () => ({ user, ready, unreachable, notice, sessionEnded, loggedOut, acknowledgeSessionEnd, retry, signIn, signOut, endSession, setUser }),
    [user, ready, unreachable, notice, sessionEnded, loggedOut, acknowledgeSessionEnd, retry, signIn, signOut, endSession],
  )
  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth must be used inside AuthProvider')
  return auth
}
