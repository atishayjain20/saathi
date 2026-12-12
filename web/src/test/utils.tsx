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
  photoUrl: null,
  verificationStatus: 'NONE',
  idType: null,
  idNumberMasked: null,
  profileComplete: false,
  role: 'USER',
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

/** Pretend a returning visitor: a stored refresh token that works and a /me response. */
export function signedInAs(user: User) {
  localStorage.setItem('saathi.refreshToken', 'old-refresh')
  server.use(
    http.post(`${API}/auth/refresh`, () =>
      HttpResponse.json({ accessToken: 'access-1', refreshToken: 'refresh-1' }),
    ),
    http.get(`${API}/me`, () => HttpResponse.json(user)),
  )
}

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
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
