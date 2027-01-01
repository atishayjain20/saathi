export const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'
/** Where this web app lives, ending in a slash: the base of every link we hand out (family live link, shared trip). */
export const webRoot = () => {
  const root = import.meta.env.VITE_WEB_URL ?? `${window.location.origin}${import.meta.env.BASE_URL}`
  return root.endsWith('/') ? root : `${root}/`
}
const REFRESH_TOKEN_KEY = 'saathi.refreshToken'

export type Gender = 'MALE' | 'FEMALE' | 'OTHER'
export type VerificationStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'
export type IdType = 'AADHAAR_MASKED' | 'DRIVING_LICENCE' | 'PASSPORT' | 'VOTER_ID'
export type TripMode = 'BUS' | 'TRAIN' | 'CAR' | 'BIKE' | 'FLIGHT' | 'OTHER'
export type LookingFor = 'ANY' | 'WOMEN' | 'MEN'
export type TravelStyle = 'BUDGET' | 'MID_RANGE' | 'LUXURY'
export type SleepHabit = 'EARLY_RISER' | 'NIGHT_OWL'
/** Smoking and drinking. */
export type HabitFrequency = 'NO' | 'SOMETIMES' | 'YES'
/** One answer to a prompt from the fixed list. `promptId` is a key the web may not know (a newer server). */
export interface ProfilePrompt {
  promptId: string
  answer: string
}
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
  travelStyle: TravelStyle | null
  sleepHabit: SleepHabit | null
  smoking: HabitFrequency | null
  drinking: HabitFrequency | null
  /** Keys from INTERESTS in labels.ts. */
  interests: string[]
  /** Own handle without "@". Others never get it from a card, only `instagramLinked`. */
  instagram: string | null
  prompts: ProfilePrompt[]
  photoUrl: string | null
  verificationStatus: VerificationStatus
  idType: IdType | null
  idNumberMasked: string | null
  rejectionReason: string | null
  profileComplete: boolean
  role: 'USER' | 'ADMIN'
  /** Push me when someone new is going where and when I am. In-app items are not affected. */
  notifyNewTravellers: boolean
}
/** How firm a trip's dates are: the exact days, any weekend until dateTo, or any time between dateFrom and dateTo. Matching always uses the range. */
export type DateFlex = 'FIXED' | 'WEEKENDS' | 'ANYTIME'
/** What the server kept from a train ticket (never the PNR). `coach` is null for a waitlisted or RAC ticket. `date` is yyyy-mm-dd or an ISO date. */
export interface TripTrain {
  number: string
  name: string | null
  date: string
  coach: string | null
}
export interface Trip {
  id: string
  sourceCity: City
  destCity: City
  dateFrom: string
  dateTo: string
  dateFlex: DateFlex
  /** Whether people going to places within 50 km of destCity also see this trip. Absent on a trip saved on a guest's phone before this existed: read as true. */
  includeNearby?: boolean
  mode: TripMode
  lookingFor: LookingFor
  note: string | null
  status: 'OPEN' | 'CLOSED'
  /** Only on my own trips (GET /trips/mine, PUT /trips/:id/train): the ticket I added, or null. */
  train?: TripTrain | null
  /** Set once the host made this a group trip; null for a solo trip. Absent on a trip saved on a guest's phone. */
  group?: { memberCount: number; pendingCount: number } | null
  /** Only on my own trips (GET /trips/mine): at least one shared link to this trip exists. */
  sharing?: boolean
}
/** A request is a match: it exists only after two people liked each other's trips. */
export type RequestStatus = 'ACCEPTED' | 'CANCELLED'
/** The average of the reviews that count, or null until 3 do. */
export type Rating = { average: number; count: number } | null
export interface OtherUser {
  id: string
  name: string | null
  /** age and gender are null once the other person has deleted their account. */
  age: number | null
  gender: Gender | null
  photoUrl: string | null
  verified: boolean
  rating: Rating
}
/** One card of a trip's deck: another traveller's trip with its owner. */
export interface DeckItem {
  id: string
  sourceCity: City
  destCity: City
  dateFrom: string
  dateTo: string
  dateFlex: DateFlex
  mode: TripMode
  lookingFor: LookingFor
  note: string | null
  /** How many interests and habits the viewer shares with the owner; 0 shows nothing. */
  inCommon: number
  /** Kilometres from the viewer's trip destination to this trip's, or null when it is the same city. */
  distanceKm: number | null
  /** Set when this trip is on the same train and date as mine. Never has a coach. Absent on an older server. */
  sameTrain?: { number: string; name: string | null } | null
  owner: {
    id: string
    name: string | null
    age: number
    gender: Gender
    homeCity: City | null
    languages: string[]
    bio: string | null
    photoUrl: string | null
    verified: boolean
    rating: Rating
    travelStyle: TravelStyle | null
    sleepHabit: SleepHabit | null
    smoking: HabitFrequency | null
    drinking: HabitFrequency | null
    interests: string[]
    prompts: ProfilePrompt[]
    instagramLinked: boolean
  }
  /** Set when this card is a group trip: people ask to join it instead of liking it. Counts only, never names. */
  group: { memberCount: number; maxMembers: number; genderCounts: Record<Gender, number> } | null
}
/** What the public share link shows: a deck card without the ids, and nothing that depends on a viewer. */
export type SharedTripCard = Omit<DeckItem, 'id' | 'owner'> & { owner: Omit<DeckItem['owner'], 'id'> }
/** The share link opened by a logged-in member: the full card (its id is needed for the like) and whether the viewer can like it. */
export interface SharedTripMember {
  item: DeckItem
  like: 'OK' | 'OWN_TRIP' | 'GENDER' | 'NOT_AVAILABLE'
}
export interface DeckPage {
  items: DeckItem[]
  hasMore: boolean
}
export type SwipeResult = { matched: false } | { matched: true; requestId: string }
/** One card of GET /trips/browse/public, for a visitor who is not logged in: no photo, no ids, first name and age only. */
export interface PublicTripCard {
  destCity: { name: string; state: string }
  dateFrom: string
  dateTo: string
  dateFlex: DateFlex
  mode: TripMode
  owner: { firstName: string; age: number | null }
}
export interface PublicBrowsePage {
  items: PublicTripCard[]
  /** True when there are more trips than the page holds: the visitor is asked to log in. */
  hasMore: boolean
}
/** Router state from Browse to the new-trip form: the trip to like (or ask to join) once the person's own trip is saved. */
export interface LikeIntent {
  tripId: string
  /** First name of the owner. */
  name: string
  ownerGender: Gender
  destCity: City
  dateFrom: string
  dateTo: string
  dateFlex: DateFlex
  group: boolean
}
export interface RequestItem {
  id: string
  status: RequestStatus
  createdAt: string
  trip: { id: string; sourceCity: City; destCity: City; dateFrom: string; dateTo: string; dateFlex: DateFlex; mode: TripMode }
  otherUser: OtherUser
  unreadCount: number
  /** The newest message of an ACCEPTED match; null for no messages or another status. Only the list has it. */
  lastMessage: ChatMessage | null
  /** The trip has ended, the review window is open and this person has not rated yet. */
  canReview: boolean
  myReviewStars: number | null
}
export interface RequestDetail extends Omit<RequestItem, 'lastMessage'> {
  phoneSharedByMe: boolean
  phoneSharedByOther: boolean
  otherPhone: string | null
  /** The other person's handle without "@", only in an ACCEPTED match. */
  otherInstagram: string | null
  /** Set only in an ACCEPTED match on the same train and date. A coach is null until that ticket is confirmed. Absent on an older server. */
  sameTrain?: { number: string; name: string | null; date: string; myCoach: string | null; otherCoach: string | null } | null
}
export interface ChatMessage {
  id: string
  senderId: string
  /** null (with deleted: true) once the sender's account was deleted. */
  body: string | null
  deleted?: boolean
  createdAt: string
}
/** A group trip is the host's trip with up to 6 people. A group lives and ends with its trip. */
export interface GroupItem {
  tripId: string
  trip: { sourceCity: City; destCity: City; dateFrom: string; dateTo: string; dateFlex: DateFlex; mode: TripMode }
  host: { id: string; name: string | null; photoUrl: string | null }
  memberCount: number
  maxMembers: number
  myStatus: 'MEMBER' | 'PENDING'
  isHost: boolean
  ended: boolean
  /** Join requests waiting; 0 unless I am the host. */
  pendingCount: number
  /** Group messages I have not read (up to 99); 0 when the group ended or my request is pending. */
  unreadCount: number
  lastMessage: ChatMessage | null
}
export interface GroupDetail extends Omit<GroupItem, 'lastMessage'> {
  members: (OtherUser & { isHost: boolean })[]
  /** Host only (else empty): the full card profile of each requester, so the host can decide. */
  pending: { user: DeckItem['owner']; requestedAt: string }[]
}
/** The shared plan of a match or a group (docs: shared plan design, section 6). */
export type PlanItemKind = 'CHECKLIST' | 'ITINERARY'
export interface PlanItem {
  id: string
  kind: PlanItemKind
  text: string
  /** Always false for an itinerary entry. */
  done: boolean
  /** Checklist only; null when unset or no longer a participant. */
  assigneeId: string | null
  /** Itinerary only: 1 to 30. */
  day: number | null
  /** Itinerary only: "HH:MM", 24-hour. */
  time: string | null
  note: string | null
  createdAt: string
  updatedAt: string
}
/** GET /requests/:id/plan and GET /groups/:tripId/plan. `readOnly` is true once the match was cancelled or the group ended. */
export interface Plan {
  items: PlanItem[]
  readOnly: boolean
}
/** GET /requests/:id/kharcha and GET /groups/:tripId/kharcha. Money is in paise (integers). `ended` is true once the match was cancelled or the group ended. */
export interface Kharcha {
  ended: boolean
  /** Everyone in the ledger plus the current participants; `current` marks who is still in the chat. */
  people: { id: string; name: string | null; deleted: boolean; current: boolean }[]
  /** Newest first. */
  expenses: { id: string; payerId: string; description: string; amountPaise: number; sharerIds: string[]; createdAt: string }[]
  settlements: { id: string; fromUserId: string; toUserId: string; amountPaise: number; createdById: string; createdAt: string }[]
  /** Positive: the person is owed money. */
  balances: { userId: string; netPaise: number }[]
  suggestions: { fromUserId: string; toUserId: string; amountPaise: number }[]
}
/** GET /requests/:id/album and GET /groups/:tripId/album. `opensOn` (yyyy-mm-dd) is always sent: the first day uploads are open, in the past once the trip has started. `canUpload` is false before then and at `max` photos, so show "opens on" only while `opensOn` is still in the future. `max` is the per-person limit. */
export interface Album {
  ended: boolean
  opensOn: string
  canUpload: boolean
  myCount: number
  max: number
  /** Newest first. `url` is a signed link that expires after about 10 minutes. */
  photos: { id: string; uploaderId: string; uploaderName: string | null; mine: boolean; url: string; createdAt: string }[]
}
/** Live location (docs: safety design section 7). A share has one latest point and no history. */
export type LocationAudience = 'MATCH' | 'GROUP' | 'LINK'
export interface ShareView {
  id: string
  audience: LocationAudience
  requestId: string | null
  tripId: string | null
  expiresAt: string
  pointAt: string | null
}
/** Someone else's active share in a chat or group, as the people in it see it. */
export interface ViewerShare {
  id: string
  ownerId: string
  lat: number | null
  lng: number | null
  accuracyM: number | null
  pointAt: string | null
  expiresAt: string
}
/** The secrets come back once, at creation. */
export interface StartedShare {
  share: ShareView
  deviceKey: string
  linkToken?: string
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

export const getAccessToken = () => accessToken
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

async function send(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  try {
    return await fetch(BASE_URL + path, {
      method,
      signal,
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

export type RefreshResult = 'refreshed' | 'rejected' | 'suspended' | 'unavailable'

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
  // The server prefixes nested validation errors with their path ("prompts.0."); show it as "Prompt 1: ".
  const readable = messages.map((m) => String(m).replace(/^prompts\.(\d+)\./, (_, i: string) => `Prompt ${Number(i) + 1}: `))
  return new ApiError(response.status, readable, data?.code)
}

/**
 * Refresh the access token now (the chat socket calls this when the server rejects its token). Ends the session like
 * `api` does when the refresh is refused. 'unavailable' means a network or server problem: the caller may try again.
 */
export async function refreshAccessToken() {
  const result = await refreshTokens()
  if (result === 'rejected' || result === 'suspended') {
    clearTokens()
    onSessionExpired(result === 'suspended' ? SUSPENDED : undefined)
  }
  return result
}

export async function api<T = void>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  let response = await send(path, method, options.body, options.signal)

  // Auth endpoints return 401 for "wrong code" etc.; that is not an expired session.
  if (response.status === 401 && !path.startsWith('/auth/')) {
    const refreshed = await refreshTokens()
    if (refreshed === 'refreshed') {
      response = await send(path, method, options.body, options.signal)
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
  // 204, and a 201 that carries no body (POST /reports), have nothing to parse.
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** The message to show a person for any failed call. */
export const errorMessages = (error: unknown, fallback = 'Something went wrong. Please try again.') =>
  error instanceof ApiError && error.messages.length > 0 ? error.messages : [fallback]
