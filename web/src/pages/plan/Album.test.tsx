import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { ApiError, type Album } from '../../api'
import { makeCollage, shareOrSave } from '../../collage'
import { API, completeUser, dateInDays, groupDetail, mockImageProcessing, renderApp, requestItem, signedInAs } from '../../test/utils'
import { formatDate } from '../../dates'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

vi.mock('../../collage', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../collage')>()), makeCollage: vi.fn(), shareOrSave: vi.fn() }))

// The viewer is Asha (u1). Ravi (u2) and Meera (u3) uploaded the other photos.
const photo = (id: string, over: Partial<Album['photos'][number]> = {}): Album['photos'][number] => ({
  id,
  uploaderId: 'u2',
  uploaderName: 'Ravi',
  mine: false,
  url: `https://files.test/${id}.jpg`,
  createdAt: '2027-01-21T10:00:00.000Z',
  ...over,
})
const mine = (id: string) => photo(id, { uploaderId: 'u1', uploaderName: 'Asha Rao', mine: true })
const album = (over: Partial<Album> = {}): Album => ({ ended: false, opensOn: dateInDays(-5), canUpload: true, myCount: 0, max: 30, photos: [], ...over })
const answer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })

/** An in-memory album API (the contract in the design). `calls` records what the browser sent. */
function serveAlbum(data: Album = album(), { base = '/requests/r1' } = {}) {
  const state = { data, gets: 0, calls: [] as { method: string; path: string; body?: unknown }[] }
  const record = async (method: string, path: string, request?: Request) => {
    state.calls.push({ method, path, body: request ? await request.json() : undefined })
  }
  let next = 1
  server.use(
    http.get(`${API}${base}/album`, () => (state.gets++, HttpResponse.json(state.data))),
    http.post(`${API}${base}/album/upload-url`, async () => {
      const key = `albums/u1/new-${next++}.jpg`
      return HttpResponse.json({ uploadUrl: `https://upload.test/${key}`, key })
    }),
    http.put('https://upload.test/*', () => new HttpResponse(null, { status: 200 })),
    http.post(`${API}${base}/album/photos`, async ({ request }) => (await record('POST', 'photos', request), HttpResponse.json({}, { status: 201 }))),
    http.delete(`${API}${base}/album/photos/:id`, async ({ params }) => (await record('DELETE', `photos/${params.id}`), new HttpResponse(null, { status: 204 }))),
    http.post(`${API}${base}/album/photos/:id/report`, async ({ request, params }) => (await record('POST', `photos/${params.id}/report`, request), new HttpResponse(null, { status: 201 }))),
  )
  return state
}

function serveMatch() {
  server.use(
    http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null, otherInstagram: null })),
    http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
  )
}

async function openAlbum(user = userEvent.setup()) {
  renderApp('/chat/r1')
  await screen.findByText(/no messages yet/i)
  await user.click(screen.getByRole('tab', { name: 'Album' }))
  return user
}
const ready = () => screen.findByRole('heading', { name: 'Trip album' })
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!
const image = (name: string) => new File([new Uint8Array(10)], name, { type: 'image/png' })

describe('Trip album', () => {
  beforeEach(() => {
    localStorage.setItem('saathi.safetyTipSeen.r1', 'yes')
    localStorage.setItem('saathi.safetyTipSeen.g1', 'yes')
    signedInAs(completeUser)
    serveMatch()
  })

  it('is the fourth tab of a match chat and a group chat', async () => {
    serveAlbum()
    await openAlbum()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Chat', 'Plan', 'Kharcha', 'Album'])
    await ready()
  })

  it('opens in a group chat on the group album path', async () => {
    const api = serveAlbum(album({ photos: [photo('p1')] }), { base: '/groups/g1' })
    server.use(
      http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
      http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
    )
    const user = userEvent.setup()
    renderApp('/groups/g1')
    await user.click(await screen.findByRole('tab', { name: 'Album' }))
    expect(await screen.findByRole('img', { name: /photo 1/i })).toBeInTheDocument()
    expect(api.gets).toBe(1)
  })

  it('shows the photos in a grid, a x/30 counter, Delete on my own photo and Report on everyone else\'s', async () => {
    serveAlbum(album({ myCount: 2, photos: [mine('p1'), photo('p2'), mine('p3'), photo('p4', { uploaderId: 'u3', uploaderName: 'Meera' })] }))
    await openAlbum()
    await ready()
    expect(screen.getByText('2/30')).toBeInTheDocument()
    const items = within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(within(items[0]).getByRole('button', { name: /^Delete/ })).toBeInTheDocument()
    expect(within(items[0]).queryByRole('button', { name: /^Report/ })).not.toBeInTheDocument()
    expect(within(items[1]).getByRole('button', { name: /^Report/ })).toBeInTheDocument()
    expect(within(items[1]).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    expect(within(items[3]).getByRole('button', { name: /^Report/ })).toBeInTheDocument()
    expect(within(items[1]).getByRole('img')).toHaveAttribute('loading', 'lazy')
    expect(within(items[1]).getByRole('img')).toHaveAttribute('src', 'https://files.test/p2.jpg')
  })

  it('says so when there are no photos yet', async () => {
    serveAlbum()
    await openAlbum()
    expect(await screen.findByText(/no photos yet/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Make collage' })).toBeDisabled()
  })

  it('says when photos open and disables Add before the trip starts', async () => {
    const opensOn = dateInDays(10)
    serveAlbum(album({ canUpload: false, opensOn }))
    await openAlbum()
    expect(await screen.findByText(`Photos open on ${formatDate(opensOn)}`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled()
  })

  it('disables Add at 30/30 and says why', async () => {
    // The real API answers canUpload:false at 30 and always sends opensOn (a past date once the trip has started).
    serveAlbum(album({ myCount: 30, canUpload: false, opensOn: dateInDays(-5), photos: [mine('p1')] }))
    await openAlbum()
    await ready()
    expect(screen.getByText('30/30')).toBeInTheDocument()
    expect(screen.queryByText(/photos open on/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled()
    expect(screen.getByText(/delete one to add more/i)).toBeInTheDocument()
  })

  it('stays usable after the match ended', async () => {
    serveAlbum(album({ ended: true }))
    await openAlbum()
    await ready()
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeEnabled()
  })

  describe('adding photos', () => {
    it('uploads the files one after another, showing "Uploading 2 of 3", confirms each key and reloads', async () => {
      mockImageProcessing()
      const api = serveAlbum()
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      server.use(
        http.post(`${API}/requests/r1/album/photos`, async ({ request }) => {
          const body = (await request.json()) as { key: string }
          api.calls.push({ method: 'POST', path: 'photos', body })
          if (body.key.endsWith('new-2.jpg')) await gate // hold the second confirm so the progress line can be read
          return HttpResponse.json({}, { status: 201 })
        }),
      )
      await openAlbum()
      await ready()
      fireEvent.change(fileInput(), { target: { files: [image('a.png'), image('b.png'), image('c.png')] } })
      expect(await screen.findByText('Uploading 2 of 3')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled()
      release()
      await waitFor(() => expect(api.calls.map((c) => (c.body as { key: string }).key)).toEqual(['albums/u1/new-1.jpg', 'albums/u1/new-2.jpg', 'albums/u1/new-3.jpg']))
      await waitFor(() => expect(screen.queryByText(/uploading/i)).not.toBeInTheDocument())
      expect(api.gets).toBeGreaterThanOrEqual(2)
    })

    it('only accepts JPEG, PNG and WebP, and lets the phone offer its camera roll', async () => {
      serveAlbum()
      await openAlbum()
      await ready()
      expect(fileInput()).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp')
      expect(fileInput()).toHaveAttribute('multiple')
    })

    it('shows the server message and stops when an upload is refused', async () => {
      mockImageProcessing()
      const api = serveAlbum()
      server.use(http.post(`${API}/requests/r1/album/upload-url`, () => answer(409, 'You can add 30 photos at most')))
      await openAlbum()
      await ready()
      fireEvent.change(fileInput(), { target: { files: [image('a.png'), image('b.png')] } })
      expect(await screen.findByRole('alert')).toHaveTextContent('You can add 30 photos at most')
      expect(api.calls).toHaveLength(0)
      expect(screen.getByRole('button', { name: 'Add photos' })).toBeEnabled()
    })

    it('uploads only what still fits under 30 and says the rest were skipped', async () => {
      mockImageProcessing()
      const api = serveAlbum(album({ myCount: 29 }))
      await openAlbum()
      await ready()
      fireEvent.change(fileInput(), { target: { files: [image('a.png'), image('b.png')] } })
      expect(await screen.findByRole('alert')).toHaveTextContent(/only 1 more photo/i)
      await waitFor(() => expect(api.calls).toHaveLength(1))
    })
  })

  describe('deleting and reporting', () => {
    it('asks before deleting my photo, deletes it, then reloads', async () => {
      const api = serveAlbum(album({ myCount: 1, photos: [mine('p1')] }))
      const user = await openAlbum()
      await ready()
      await user.click(screen.getByRole('button', { name: /^Delete/ }))
      const dialog = await screen.findByRole('dialog', { name: /delete this photo/i })
      await user.click(within(dialog).getByRole('button', { name: 'No, keep it' }))
      expect(api.calls).toHaveLength(0)
      await user.click(screen.getByRole('button', { name: /^Delete/ }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, delete photo' }))
      await waitFor(() => expect(api.calls).toEqual([{ method: 'DELETE', path: 'photos/p1', body: undefined }]))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(api.gets).toBeGreaterThanOrEqual(2)
    })

    it('reports someone else\'s photo to the photo report path, with a reason and optional details', async () => {
      const api = serveAlbum(album({ photos: [photo('p2')] }))
      const user = await openAlbum()
      await ready()
      await user.click(screen.getByRole('button', { name: /^Report/ }))
      const dialog = await screen.findByRole('dialog', { name: /report photo/i })
      await user.selectOptions(within(dialog).getByLabelText('Reason'), 'HARASSMENT')
      await user.type(within(dialog).getByLabelText(/details/i), 'Not okay')
      await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
      expect(await within(dialog).findByRole('status')).toHaveTextContent(/thank you/i)
      expect(api.calls).toEqual([{ method: 'POST', path: 'photos/p2/report', body: { reason: 'HARASSMENT', details: 'Not okay' } }])
    })
  })

  describe('collage', () => {
    const seven = () => album({ photos: Array.from({ length: 7 }, (_, i) => photo(`p${i + 1}`)) })

    it('selects 1 to 6 photos with aria-pressed and disables the rest at 6', async () => {
      serveAlbum(seven())
      const user = await openAlbum()
      await ready()
      await user.click(screen.getByRole('button', { name: 'Make collage' }))
      const tiles = screen.getAllByRole('button', { name: /^Photo \d/ })
      expect(tiles).toHaveLength(7)
      expect(screen.getByRole('button', { name: 'Preview collage' })).toBeDisabled()
      for (const tile of tiles.slice(0, 6)) await user.click(tile)
      expect(tiles.slice(0, 6).every((tile) => tile.getAttribute('aria-pressed') === 'true')).toBe(true)
      expect(tiles[6]).toHaveAttribute('aria-pressed', 'false')
      expect(tiles[6]).toBeDisabled()
      expect(screen.getByText('6 of 6 selected')).toBeInTheDocument()
      await user.click(tiles[0])
      expect(tiles[0]).toHaveAttribute('aria-pressed', 'false')
      expect(tiles[6]).toBeEnabled()
    })

    it('builds the collage from the chosen photos, previews it, and hands it to Save or share', async () => {
      const blob = new Blob(['jpeg'], { type: 'image/jpeg' })
      vi.mocked(makeCollage).mockResolvedValue(blob)
      vi.mocked(shareOrSave).mockResolvedValue('saved')
      URL.createObjectURL = vi.fn(() => 'blob:collage')
      URL.revokeObjectURL = vi.fn()
      serveAlbum(seven())
      const user = await openAlbum()
      await ready()
      await user.click(screen.getByRole('button', { name: 'Make collage' }))
      await user.click(screen.getByRole('button', { name: /^Photo 2/ }))
      await user.click(screen.getByRole('button', { name: /^Photo 5/ }))
      await user.click(screen.getByRole('button', { name: 'Preview collage' }))
      const dialog = await screen.findByRole('dialog', { name: /collage/i })
      expect(makeCollage).toHaveBeenCalledWith('/requests/r1/album', ['p2', 'p5'])
      expect(await within(dialog).findByRole('img', { name: /collage preview/i })).toHaveAttribute('src', 'blob:collage')
      await user.click(within(dialog).getByRole('button', { name: 'Save or share' }))
      expect(shareOrSave).toHaveBeenCalledWith(blob, 'saathi-trip-collage.jpg')
      expect(await within(dialog).findByRole('status')).toHaveTextContent(/saved/i)
      await user.click(within(dialog).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:collage')
    })

    it('shows why a collage could not be made in the preview, and Try again makes it once more', async () => {
      vi.mocked(makeCollage).mockRejectedValueOnce(new ApiError(0, ['Could not load the photos.']))
      vi.mocked(makeCollage).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }))
      URL.createObjectURL = vi.fn(() => 'blob:collage')
      URL.revokeObjectURL = vi.fn()
      serveAlbum(seven())
      const user = await openAlbum()
      await ready()
      await user.click(screen.getByRole('button', { name: 'Make collage' }))
      await user.click(screen.getByRole('button', { name: /^Photo 1/ }))
      await user.click(screen.getByRole('button', { name: 'Preview collage' }))
      const dialog = await screen.findByRole('dialog', { name: /collage/i })
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load the photos.')
      await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
      expect(await within(dialog).findByRole('img', { name: /collage preview/i })).toBeInTheDocument()
      expect(makeCollage).toHaveBeenCalledTimes(2)
    })
  })

  it('reloads when another person changes the album of this match, and ignores other chats', async () => {
    const api = serveAlbum(album({ photos: [photo('p1')] }))
    await openAlbum()
    await ready()
    const socket = await connectedSocket()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await act(async () => socket.emit('album-updated', { requestId: 'other', tripId: null }))
    await act(async () => vi.advanceTimersByTime(1500))
    expect(api.gets).toBe(1)
    await act(async () => socket.emit('album-updated', { requestId: 'r1', tripId: null }))
    await act(async () => vi.advanceTimersByTime(1500))
    await waitFor(() => expect(api.gets).toBe(2))
  })

  it('says the album is gone when the server answers 404', async () => {
    server.use(http.get(`${API}/requests/r1/album`, () => answer(404, 'Not found')))
    await openAlbum()
    expect(await screen.findByRole('alert')).toHaveTextContent(/album is no longer available/i)
  })
})
