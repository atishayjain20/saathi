import { http, HttpResponse } from 'msw'
import type { Album } from './api'
import { COLLAGE_HEIGHT, COLLAGE_WIDTH, FOOTER_HEIGHT, coverCrop, collageCells, makeCollage, shareOrSave } from './collage'
import { ShareImage, nativeShareAvailable } from './native/shareImage'
import { API } from './test/utils'
import { server } from './test/setup'

vi.mock('./native/shareImage', () => ({ ShareImage: { share: vi.fn() }, nativeShareAvailable: vi.fn(() => false) }))

describe('collageCells', () => {
  it.each([1, 2, 3, 4, 5, 6])('lays %s photos out inside the picture, above the footer, without overlap', (count) => {
    const cells = collageCells(count)
    expect(cells).toHaveLength(count)
    for (const cell of cells) {
      expect(cell.x).toBeGreaterThanOrEqual(0)
      expect(cell.y).toBeGreaterThanOrEqual(0)
      expect(cell.x + cell.width).toBeLessThanOrEqual(COLLAGE_WIDTH)
      expect(cell.y + cell.height).toBeLessThanOrEqual(COLLAGE_HEIGHT - FOOTER_HEIGHT)
      expect(cell.width).toBeGreaterThan(100)
      expect(cell.height).toBeGreaterThan(100)
    }
    cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
      expect(apart).toBe(true)
    }))
  })

  it('uses one, two or three columns per row and fills the width', () => {
    const columnsPerRow = (count: number) => {
      const rows = new Map<number, number>()
      for (const cell of collageCells(count)) rows.set(cell.y, (rows.get(cell.y) ?? 0) + 1)
      return [...rows.values()]
    }
    expect(columnsPerRow(1)).toEqual([1])
    expect(columnsPerRow(2)).toEqual([1, 1])
    expect(columnsPerRow(3)).toEqual([1, 2])
    expect(columnsPerRow(4)).toEqual([2, 2])
    expect(columnsPerRow(5)).toEqual([2, 3])
    expect(columnsPerRow(6)).toEqual([3, 3])
    const last = collageCells(5).filter((cell) => cell.y === collageCells(5)[4].y)
    expect(last[last.length - 1].x + last[last.length - 1].width).toBe(COLLAGE_WIDTH)
  })

  it('refuses a count outside 1 to 6', () => {
    expect(() => collageCells(0)).toThrow()
    expect(() => collageCells(7)).toThrow()
  })
})

describe('coverCrop', () => {
  it('crops the sides of a wide photo and the top and bottom of a tall one, centred, to the cell shape', () => {
    expect(coverCrop(4000, 3000, { x: 0, y: 0, width: 500, height: 500 })).toEqual({ sx: 500, sy: 0, sw: 3000, sh: 3000 })
    expect(coverCrop(3000, 4000, { x: 0, y: 0, width: 500, height: 500 })).toEqual({ sx: 0, sy: 500, sw: 3000, sh: 3000 })
    expect(coverCrop(1000, 1000, { x: 0, y: 0, width: 400, height: 200 })).toEqual({ sx: 0, sy: 250, sw: 1000, sh: 500 })
  })
})

const listed = (ids: string[]): Album => ({
  ended: false,
  opensOn: '2027-01-01',
  canUpload: true,
  myCount: 0,
  max: 30,
  photos: ids.map((id) => ({ id, uploaderId: 'u2', uploaderName: 'Ravi', mine: false, url: `https://files.test/${id}.jpg?sig=fresh`, createdAt: '2027-01-21T10:00:00.000Z' })),
})

/** jsdom has no canvas. The context is a recorder, and toBlob hands back a JPEG blob. */
function stubCanvas() {
  const calls: { name: string; args: unknown[] }[] = []
  const context = new Proxy({}, { get: (_, name: string) => (name === 'measureText' ? () => ({ width: 100 }) : (...args: unknown[]) => void calls.push({ name, args })), set: () => true })
  const canvas = { width: 0, height: 0 }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback, type) {
    canvas.width = this.width
    canvas.height = this.height
    callback(new Blob(['jpeg'], { type }))
  })
  const bitmap = () => ({ width: 4000, height: 3000, close: vi.fn() })
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap()))
  return { calls, canvas }
}

describe('makeCollage', () => {
  it('fetches a fresh list, downloads each photo with CORS, and draws a 1080x1350 JPEG with the Saathi footer', async () => {
    const { calls, canvas } = stubCanvas()
    let listCalls = 0
    const downloaded: string[] = []
    server.use(
      http.get(`${API}/requests/r1/album`, () => (listCalls++, HttpResponse.json(listed(['p1', 'p2', 'p3'])))),
      http.get('https://files.test/:file', ({ request }) => (downloaded.push(request.url), new HttpResponse(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } }))),
      http.get(`${API}/icon-192.png`, () => new HttpResponse(new Uint8Array([4]), { headers: { 'Content-Type': 'image/png' } })),
    )
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const blob = await makeCollage('/requests/r1/album', ['p3', 'p1'])
    expect(blob.type).toBe('image/jpeg')
    expect(canvas).toEqual({ width: 1080, height: 1350 })
    expect(listCalls).toBe(1)
    expect(downloaded).toEqual(['https://files.test/p3.jpg?sig=fresh', 'https://files.test/p1.jpg?sig=fresh']) // in the order chosen
    for (const [input, init] of fetchSpy.mock.calls) {
      if (String(input).startsWith('https://files.test')) expect(init).toMatchObject({ mode: 'cors' })
    }
    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledTimes(3) // two photos and the icon
    expect(calls.filter((c) => c.name === 'drawImage')).toHaveLength(3)
    expect(calls.find((c) => c.name === 'fillText')?.args[0]).toBe('Saathi')
  })

  it('still makes the collage when the icon cannot be loaded', async () => {
    stubCanvas()
    server.use(
      http.get(`${API}/requests/r1/album`, () => HttpResponse.json(listed(['p1']))),
      http.get('https://files.test/:file', () => new HttpResponse(new Uint8Array([1]))),
      http.get(`${API}/icon-192.png`, () => new HttpResponse(null, { status: 404 })),
    )
    await expect(makeCollage('/requests/r1/album', ['p1'])).resolves.toBeInstanceOf(Blob)
  })

  it('says so when a chosen photo is no longer in the album', async () => {
    stubCanvas()
    server.use(http.get(`${API}/requests/r1/album`, () => HttpResponse.json(listed(['p1']))))
    await expect(makeCollage('/requests/r1/album', ['p1', 'gone'])).rejects.toMatchObject({ messages: [expect.stringMatching(/no longer in the album/i)] })
  })

  it('says so when a photo cannot be downloaded (for example the storage blocks the website)', async () => {
    stubCanvas()
    server.use(
      http.get(`${API}/requests/r1/album`, () => HttpResponse.json(listed(['p1']))),
      http.get('https://files.test/:file', () => HttpResponse.error()),
    )
    await expect(makeCollage('/requests/r1/album', ['p1'])).rejects.toMatchObject({ messages: [expect.stringMatching(/could not load/i)] })
  })

  it('refuses 0 or more than 6 photos', async () => {
    await expect(makeCollage('/requests/r1/album', [])).rejects.toThrow()
    await expect(makeCollage('/requests/r1/album', ['1', '2', '3', '4', '5', '6', '7'])).rejects.toThrow()
  })
})

describe('shareOrSave', () => {
  const blob = new Blob(['jpeg'], { type: 'image/jpeg' })
  const clicks: HTMLAnchorElement[] = []
  beforeEach(() => {
    clicks.length = 0
    URL.createObjectURL = vi.fn(() => 'blob:download')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this)
    })
    vi.mocked(nativeShareAvailable).mockReturnValue(false)
    vi.mocked(ShareImage.share).mockReset()
  })

  it('shares the file with the share sheet when the browser can share files', async () => {
    const share = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => true) })
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    await expect(shareOrSave(blob, 'trip.jpg')).resolves.toBe('shared')
    const [{ files }] = share.mock.calls[0] as unknown as [{ files: File[] }]
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ name: 'trip.jpg', type: 'image/jpeg' })
    expect(clicks).toHaveLength(0)
  })

  it('does nothing more when the person closes the share sheet', async () => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('closed', 'AbortError') } })
    await expect(shareOrSave(blob, 'trip.jpg')).resolves.toBe('cancelled')
    expect(clicks).toHaveLength(0)
  })

  it('downloads the file when the browser cannot share files', async () => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false })
    Object.defineProperty(navigator, 'share', { configurable: true, value: vi.fn() })
    await expect(shareOrSave(blob, 'trip.jpg')).resolves.toBe('saved')
    expect(clicks).toHaveLength(1)
    expect(clicks[0].download).toBe('trip.jpg')
    expect(clicks[0].href).toBe('blob:download')
  })

  it('downloads when the browser has no Web Share at all', async () => {
    Reflect.deleteProperty(navigator, 'canShare')
    Reflect.deleteProperty(navigator, 'share')
    await expect(shareOrSave(blob, 'trip.jpg')).resolves.toBe('saved')
    expect(clicks).toHaveLength(1)
  })

  it('in the Android app, sends the picture to the native share sheet as base64', async () => {
    vi.mocked(nativeShareAvailable).mockReturnValue(true)
    vi.mocked(ShareImage.share).mockResolvedValue(undefined)
    await expect(shareOrSave(blob, 'trip.jpg')).resolves.toBe('shared')
    expect(ShareImage.share).toHaveBeenCalledWith({ data: btoa('jpeg'), title: 'Saathi trip collage' })
    expect(clicks).toHaveLength(0)
  })
})
