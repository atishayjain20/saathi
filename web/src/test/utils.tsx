import { Blob as NodeBlob } from 'node:buffer'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { AuthProvider } from '../auth'
import { AppRoutes } from '../App'
import type { User } from '../api'
import { server } from './setup'

export const API = 'http://localhost:3000'

export const newUser: User = {
  id: 'u1',
  phone: '+919876543210',
  name: null,
  dob: null,
  gender: null,
  homeCity: null,
  languages: [],
  bio: null,
  travelStyle: null,
  sleepHabit: null,
  smoking: null,
  drinking: null,
  interests: [],
  instagram: null,
  prompts: [],
  photoUrl: null,
  verificationStatus: 'NONE',
  idType: null,
  idNumberMasked: null,
  rejectionReason: null,
  profileComplete: false,
  role: 'USER',
  notifyNewTravellers: true,
}

export const completeUser: User = {
  ...newUser,
  name: 'Asha Rao',
  dob: '1995-04-12',
  gender: 'FEMALE',
  homeCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  languages: ['English', 'Hindi'],
  photoUrl: 'http://localhost:3000/photo.jpg',
  profileComplete: true,
}

export const adminUser: User = { ...completeUser, id: 'admin1', name: 'Founder One', role: 'ADMIN' }

/** Pretend a returning visitor: a stored refresh token that works and a /me response. */
export function signedInAs(user: User) {
  localStorage.setItem('saathi.refreshToken', 'old-refresh')
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({ accessToken: 'access-1', refreshToken: 'refresh-1' }),
    ),
    http.get(`${API}/me`, () => HttpResponse.json(user)),
    http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: 0 })), // every page's header asks for it
    http.get(`${API}/trips/mine`, () => HttpResponse.json([])), // Home asks for the next trip
    http.get(`${API}/groups`, () => HttpResponse.json([])), // the Chats badge counts group unread and requests
    http.get(`${API}/location-shares/config`, () => HttpResponse.json({ enabled: false })), // live location is off unless a test turns it on
    http.get(`${API}/trips/train-check`, () => HttpResponse.json({ enabled: false })), // the train ticket form is off unless a test turns it on
  )
}

/** `entry` is a path, or `{ pathname, state }` for a page reached with router state (e.g. the `from` of a login redirect). */
export function renderApp(entry: string | { pathname: string; state: unknown }) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  )
}

/** jsdom has no canvas or createImageBitmap: pretend a 4000x3000 photo compresses to `compressedBytes`. */
export function mockImageProcessing(compressedBytes = 1000) {
  const canvas = { width: 0, height: 0 }
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4000, height: 3000, close: vi.fn() })))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback, type) {
    canvas.width = this.width
    canvas.height = this.height
    callback(new NodeBlob([new Uint8Array(compressedBytes)], { type }) as unknown as Blob)
  })
  let previewCount = 0
  const previews = { create: vi.fn(() => `blob:preview-${previewCount++}`), revoke: vi.fn() }
  URL.createObjectURL = previews.create
  URL.revokeObjectURL = previews.revoke
  return { canvas, previews }
}

/** Upload-URL and PUT handlers that record what the browser sent. */
export function mockStorage(uploadUrlPath: string, key: string) {
  const sent = { urlRequestContentType: null as string | null, putContentType: null as string | null }
  server.use(
    http.post(`${API}${uploadUrlPath}`, async ({ request }) => {
      sent.urlRequestContentType = ((await request.json()) as { contentType: string }).contentType
      return HttpResponse.json({ uploadUrl: `${API}/storage/${key}`, key })
    }),
    http.put(`${API}/storage/${key}`, ({ request }) => {
      sent.putContentType = request.headers.get('content-type')
      return new HttpResponse(null, { status: 200 })
    }),
  )
  return sent
}

const CITIES = [
  { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
]

/** /cities?q= that matches names starting with the query. */
export function mockCities() {
  server.use(
    http.get(`${API}/cities`, ({ request }) => {
      const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase()
      return HttpResponse.json(CITIES.filter((c) => c.name.toLowerCase().startsWith(q)))
    }),
  )
}

/** India calendar date `days` from today, as yyyy-mm-dd (the app's "today" is India time). */
export function dateInDays(days: number) {
  return new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

/** A match as GET /requests returns it. */
export const requestItem = (id: string, over: Record<string, unknown> = {}, otherUser: Record<string, unknown> = {}) => ({
  id,
  status: 'ACCEPTED',
  createdAt: '2027-01-05T10:00:00.000Z',
  trip: {
    id: 't1',
    sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
    destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
    dateFrom: '2027-01-20',
    dateTo: '2027-01-24',
    dateFlex: 'FIXED',
    mode: 'BUS',
  },
  otherUser: { id: 'o1', name: 'Meera Nair', age: 29, gender: 'FEMALE', photoUrl: `${API}/photos/o1.jpg`, verified: true, ...otherUser },
  unreadCount: 0,
  lastMessage: null,
  ...over,
})

/** One of my own trips as GET /trips/mine returns it. Dates are in the future so the trip counts as open. */
export const myTrip = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: dateInDays(30),
  dateTo: dateInDays(34),
  dateFlex: 'FIXED',
  includeNearby: true,
  mode: 'BUS',
  lookingFor: 'ANY',
  note: null,
  status: 'OPEN',
  ...over,
})

/** A card as GET /trips/:id/deck returns it. */
export const deckItem = (id: string, over: Record<string, unknown> = {}, owner: Record<string, unknown> = {}) => ({
  id,
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: '2027-01-20',
  dateTo: '2027-01-24',
  dateFlex: 'FIXED',
  mode: 'BUS',
  lookingFor: 'ANY',
  note: null,
  inCommon: 0,
  distanceKm: null,
  owner: {
    id: `owner-${id}`,
    name: 'Meera Nair',
    age: 29,
    gender: 'FEMALE',
    homeCity: { id: 3, name: 'Pune', state: 'Maharashtra' },
    languages: ['English', 'Hindi'],
    bio: 'Love hill stations and chai.',
    photoUrl: `${API}/photos/${id}.jpg`,
    verified: true,
    travelStyle: null,
    sleepHabit: null,
    smoking: null,
    drinking: null,
    interests: [],
    prompts: [],
    instagramLinked: false,
    ...owner,
  },
  ...over,
})

export const chatMessage = (id: string, body: string, senderId = 'o1') => ({ id, senderId, body, createdAt: '2027-01-06T09:30:00.000Z' })

/** A group as GET /groups returns it: someone else's group of 3, which I am in. */
export const groupItem = (tripId: string, over: Record<string, unknown> = {}) => ({
  tripId,
  trip: {
    sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
    destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
    dateFrom: '2027-01-20',
    dateTo: '2027-01-24',
    dateFlex: 'FIXED',
    mode: 'BUS',
  },
  host: { id: 'h1', name: 'Meera Nair', photoUrl: `${API}/photos/h1.jpg` },
  memberCount: 3,
  maxMembers: 6,
  myStatus: 'MEMBER',
  isHost: false,
  ended: false,
  pendingCount: 0,
  unreadCount: 0,
  lastMessage: null,
  ...over,
})

/** A member as GroupDetail lists them. */
export const groupMember = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  age: 29,
  gender: 'FEMALE',
  photoUrl: null,
  verified: true,
  rating: null,
  isHost: false,
  ...over,
})

/** A requester as GroupDetail.pending lists them. */
export const groupRequester = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  user: { id, name, age: 31, gender: 'MALE', homeCity: { id: 3, name: 'Pune', state: 'Maharashtra' }, languages: ['English', 'Marathi'], bio: 'Trekker.', photoUrl: null, verified: true, rating: null, travelStyle: null, sleepHabit: null, smoking: null, drinking: null, interests: [], prompts: [], instagramLinked: false, ...over },
  requestedAt: '2027-01-05T10:00:00.000Z',
})

/** A group as GET /groups/:tripId returns it. I am Asha, a member; Meera is the host. */
export const groupDetail = (tripId: string, over: Record<string, unknown> = {}) => ({
  ...groupItem(tripId),
  members: [groupMember('h1', 'Meera Nair', { isHost: true }), groupMember('u1', 'Asha Rao'), groupMember('m3', 'Kabir Shah', { gender: 'MALE' })],
  pending: [],
  ...over,
})
