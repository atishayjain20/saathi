import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, ApiError, clearTokens, getRefreshToken, saveTokens, setOnSessionExpired, type Tokens, type User } from './api'

interface Auth {
  user: User | null
  /** False until we know whether a stored session is still valid. */
  ready: boolean
  /** A stored session exists but the server could not be reached, so we do not know if it is still valid. */
  unreachable: boolean
  /** Why the user was signed out against their will, shown on the login page. */
  notice: string | null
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
      setUser(null)
      setNotice(message ?? null)
    })
    if (getRefreshToken()) loadSession()
  }, [loadSession])

  const retry = useCallback(() => {
    setUnreachable(false)
    setReady(false)
    loadSession()
  }, [loadSession])

  const signIn = useCallback((tokens: Tokens, signedInUser: User) => {
    saveTokens(tokens)
    setNotice(null)
    setUser(signedInUser)
  }, [])

  const endSession = useCallback(() => {
    clearTokens()
    setUser(null)
  }, [])

  const signOut = useCallback(() => {
    const refreshToken = getRefreshToken()
    endSession()
    // Tell the server in the background; the user is already signed out here whatever it answers.
    if (refreshToken) api('/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {})
  }, [endSession])

  const value = useMemo(
    () => ({ user, ready, unreachable, notice, retry, signIn, signOut, endSession, setUser }),
    [user, ready, unreachable, notice, retry, signIn, signOut, endSession],
  )
  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth must be used inside AuthProvider')
  return auth
}
