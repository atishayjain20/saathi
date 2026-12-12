import { http, HttpResponse } from 'msw'
import { uploadImage, validateImageFile } from './image'
import { API, mockImageProcessing, mockStorage } from './test/utils'
import { server } from './test/setup'

const file = (type: string, size = 1000) => new File([new Uint8Array(size)], 'x', { type })

describe('validateImageFile', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s', (type) => {
    expect(validateImageFile(file(type))).toBeNull()
  })
  it('rejects other types', () => {
    expect(validateImageFile(file('image/gif'))).toMatch(/JPEG, PNG or WebP/)
    expect(validateImageFile(file('application/pdf'))).toMatch(/JPEG, PNG or WebP/)
  })
  it('accepts a large original: it is compressed before the 5 MB limit applies', () => {
    expect(validateImageFile(file('image/png', 12 * 1024 * 1024))).toBeNull()
  })
})

describe('uploadImage', () => {
  it('shrinks to 1600px, and the upload-URL request matches what is PUT (type and exact size)', async () => {
    const { canvas } = mockImageProcessing(2345)
    let urlRequest: unknown
    let put: { type: string | null; length: string | null } | undefined
    server.use(
      http.post(`${API}/me/photo-upload-url`, async ({ request }) => {
        urlRequest = await request.json()
        return HttpResponse.json({ uploadUrl: `${API}/storage/k1`, key: 'k1' })
      }),
      http.put(`${API}/storage/k1`, ({ request }) => {
        put = { type: request.headers.get('content-type'), length: request.headers.get('content-length') }
        return new HttpResponse(null, { status: 200 })
      }),
    )
    await expect(uploadImage(file('image/png', 9 * 1024 * 1024), '/me/photo-upload-url')).resolves.toBe('k1')
    expect(canvas).toEqual({ width: 1600, height: 1200 })
    expect(urlRequest).toEqual({ contentType: 'image/jpeg', contentLength: 2345 })
    expect(put).toEqual({ type: 'image/jpeg', length: '2345' })
  })

  it('rejects when the compressed image is still over 5 MB, without asking for an upload URL', async () => {
    mockImageProcessing(5 * 1024 * 1024 + 1)
    await expect(uploadImage(file('image/png'), '/me/photo-upload-url')).rejects.toMatchObject({
      messages: [expect.stringMatching(/5 MB/)],
    })
  })

  it('reports a failed PUT', async () => {
    mockImageProcessing()
    mockStorage('/me/photo-upload-url', 'k2')
    server.use(http.put(`${API}/storage/k2`, () => new HttpResponse(null, { status: 403 })))
    await expect(uploadImage(file('image/png'), '/me/photo-upload-url')).rejects.toMatchObject({
      messages: [expect.stringMatching(/could not be uploaded/)],
    })
  })
})
