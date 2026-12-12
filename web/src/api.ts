const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'
const REFRESH_TOKEN_KEY = 'saathi.refreshToken'

export type Gender = 'MALE' | 'FEMALE' | 'OTHER'
export type VerificationStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'
export type IdType = 'AADHAAR_MASKED' | 'DRIVING_LICENCE' | 'PASSPORT' | 'VOTER_ID'
export type TripMode = 'BUS' | 'TRAIN' | 'CAR' | 'BIKE' | 'FLIGHT' | 'OTHER'
export type LookingFor = 'ANY' | 'WOMEN' | 'MEN'
export interface City {
  id: number
  name: string
  state: string
}
export interface User {
  id: string
  phone: string
  name: string | null
  dob: string | null
  gender: Gender | null
  homeCity: City | null
  languages: string[]
  bio: string | null
  photoUrl: string | null
  verificationStatus: VerificationStatus
  idType: IdType | null
  idNumberMasked: string | null
  rejectionReason: string | null
  profileComplete: boolean
  role: 'USER' | 'ADMIN'
}
export interface Trip {
  id: string
  sourceCity: City
  destCity: City
  dateFrom: string
  dateTo: string
  mode: TripMode
  lookingFor: LookingFor
  note: string | null
  status: 'OPEN' | 'CLOSED'
}
export interface Tokens {
  accessToken: string
  refreshToken: string
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public messages: string[],
    /** Machine-readable reason from the server, e.g. ACCOUNT_SUSPENDED. */
    public code?: string,
  ) {
    super(messages.join(' '))
  }
}

// Trade-off: the access token lives only in memory (XSS cannot read it after a reload);
// the refresh token sits in localStorage so a reload keeps the user logged in, at the cost of XSS exposure.
let accessToken: string | null = null
let onSessionExpired: (message?: string) => void = () => {}

export const getRefreshToken = () => localStorage.getItem(REFRESH_TOKEN_KEY)
export function saveTokens(tokens: Tokens) {
  accessToken = tokens.accessToken
  localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken)
}
export function clearTokens() {
  accessToken = null
  localStorage.removeItem(REFRESH_TOKEN_KEY)
}
/** Called when a refresh fails, so the UI can drop the user back to /login. */
export const setOnSessionExpired = (callback: (message?: string) => void) => {
  onSessionExpired = callback
}

const UNREACHABLE = 'Could not reach Saathi. Check your connection and try again.'

async function send(path: string, method: string, body?: unknown) {
  try {
    return await fetch(BASE_URL + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, [UNREACHABLE]) // status 0 means "no answer from the server": safe to retry
  }
}

const SUSPENDED = 'Your account has been suspended'
const SUSPENDED_CODE = 'ACCOUNT_SUSPENDED'

type RefreshResult = 'refreshed' | 'rejected' | 'suspended' | 'unavailable'

async function refreshOnce(): Promise<RefreshResult> {
  // Read the token only now: another tab may have rotated it while we waited for the lock,
  // and the server revokes every token if an already-rotated one is used again.
  const refreshToken = getRefreshToken()
  if (!refreshToken) return 'rejected'
  try {
    const response = await send('/auth/refresh', 'POST', { refreshToken })
    if (response.ok) {
      saveTokens(await response.json())
      return 'refreshed'
    }
    // Only a 401/403 means the session is really over; a 5xx must not log the user out.
    if (response.status === 403 && (await toApiError(response)).code === SUSPENDED_CODE) return 'suspended'
    return response.status === 401 || response.status === 403 ? 'rejected' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

// One shared promise so several requests that hit 401 together trigger a single refresh in this tab;
// the Web Lock does the same across tabs (browsers without it fall back to the in-tab promise only).
let refreshing: Promise<RefreshResult> | null = null
function refreshTokens() {
  refreshing ??= ('locks' in navigator ? navigator.locks.request('saathi-refresh', refreshOnce) : refreshOnce()).finally(() => {
    refreshing = null
  })
  return refreshing
}

async function toApiError(response: Response) {
  const data = await response.json().catch(() => null)
  const message = data?.message
  const messages = Array.isArray(message) ? message : message ? [String(message)] : []
  return new ApiError(response.status, messages, data?.code)
}

export async function api<T = void>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  let response = await send(path, method, options.body)

  // Auth endpoints return 401 for "wrong code" etc.; that is not an expired session.
  if (response.status === 401 && !path.startsWith('/auth/')) {
    const refreshed = await refreshTokens()
    if (refreshed === 'refreshed') {
      response = await send(path, method, options.body)
    } else if (refreshed === 'unavailable') {
      throw new ApiError(0, [UNREACHABLE])
    } else if (refreshed === 'suspended') {
      clearTokens()
      onSessionExpired(SUSPENDED)
      throw new ApiError(403, [SUSPENDED], SUSPENDED_CODE)
    } else {
      clearTokens()
      onSessionExpired()
    }
  }

  if (!response.ok) {
    const error = await toApiError(response)
    // Only this code means a ban; other 403s (e.g. "Complete your profile first") are ordinary errors.
    if (error.status === 403 && error.code === SUSPENDED_CODE) {
      clearTokens()
      onSessionExpired(SUSPENDED)
    }
    throw error
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

/** The message to show a person for any failed call. */
export const errorMessages = (error: unknown, fallback = 'Something went wrong. Please try again.') =>
  error instanceof ApiError && error.messages.length > 0 ? error.messages : [fallback]
