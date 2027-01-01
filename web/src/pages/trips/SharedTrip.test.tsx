import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { API, completeUser, deckItem, newUser, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'
import { shareTripOnWhatsApp } from './SharedTrip'

const opened = vi.hoisted(() => vi.fn())
vi.mock('../../safety/sos', async (original) => ({ ...(await original<typeof import('../../safety/sos')>()), openUri: opened }))

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv'
const ADDRESS = `/#trip=${TOKEN}`

/** What the public route sends: the deck card without the trip id, owner id, inCommon and distanceKm. */
const sharedCard = (over: Record<string, unknown> = {}) => {
  const card: Record<string, unknown> & { owner: Record<string, unknown> } = deckItem('t1', { group: null, ...over })
  const owner = { ...card.owner }
  delete owner.id
  for (const key of ['id', 'inCommon', 'distanceKm']) delete card[key]
  return { ...card, owner }
}
const servePublic = (card = sharedCard()) => server.use(http.get(`${API}/trips/shared/${TOKEN}`, () => HttpResponse.json(card)))
const serveMember = (like: string, item: Record<string, unknown> = deckItem('t1', { group: null })) =>
  server.use(http.get(`${API}/trips/shared/${TOKEN}/member`, () => HttpResponse.json({ item, like })))
const gone = (path = '') => server.use(http.get(`${API}/trips/shared/${TOKEN}${path}`, () => HttpResponse.json({ statusCode: 404, message: 'This link no longer works' }, { status: 404 })))

describe('SharedTrip page', () => {
  describe('someone who is not logged in', () => {
    it('shows the full card with the photo, and a Log in to like link that brings them back to this link', async () => {
      servePublic()
      renderApp(ADDRESS)
      expect(await screen.findByRole('heading', { name: /meera nair/i })).toBeInTheDocument()
      expect(screen.getByRole('img', { name: /photo of meera nair/i })).toHaveAttribute('src', `${API}/photos/t1.jpg`)
      expect(screen.getByText(/Jaipur → Manali/)).toBeInTheDocument()
      expect(screen.getByText(/Love hill stations and chai/)).toBeInTheDocument()
      const login = screen.getByRole('link', { name: /log in to like/i })
      expect(login).toHaveAttribute('href', '/login')
      await userEvent.setup().click(login)
      expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    })

    it('says the link no longer works, with a way to Browse, when the server answers 404', async () => {
      gone()
      renderApp(ADDRESS)
      expect(await screen.findByRole('status')).toHaveTextContent('This link no longer works. The trip may be closed or over.')
      expect(screen.getByRole('link', { name: /browse/i })).toHaveAttribute('href', '/browse')
    })

    it('says the same when the address carries no token', async () => {
      renderApp('/#trip=')
      expect(await screen.findByRole('status')).toHaveTextContent('This link no longer works')
    })

    it('says the server is waking up while it waits', async () => {
      server.use(http.get(`${API}/trips/shared/${TOKEN}`, async () => (await delay(200), HttpResponse.json(sharedCard()))))
      renderApp(ADDRESS)
      expect(await screen.findByText(/waking up… this can take up to a minute/i)).toBeInTheDocument()
      expect(await screen.findByRole('heading', { name: /meera nair/i })).toBeInTheDocument()
    })

    it('shows the too-many-requests message on 429', async () => {
      server.use(http.get(`${API}/trips/shared/${TOKEN}`, () => HttpResponse.json({ message: 'ThrottlerException' }, { status: 429 })))
      renderApp(ADDRESS)
      expect(await screen.findByText('Too many requests. Try again in a minute.')).toBeInTheDocument()
    })
  })

  describe('a signed-in user', () => {
    beforeEach(() => signedInAs(completeUser))

    it('stays on the shared trip: no redirect to /home', async () => {
      serveMember('OK')
      renderApp(ADDRESS)
      expect(await screen.findByRole('heading', { name: /meera nair/i })).toBeInTheDocument()
      expect(screen.queryByText(/hi, asha/i)).not.toBeInTheDocument()
    })

    it('Like goes to /trips/new with the same LikeIntent Browse builds', async () => {
      signedInAs({ ...completeUser, verificationStatus: 'APPROVED' })
      serveMember('OK', deckItem('t1', { group: null }, { name: 'Meera Nair' }))
      server.use(http.get(`${API}/cities`, () => HttpResponse.json([])))
      renderApp(ADDRESS)
      await userEvent.setup().click(await screen.findByRole('button', { name: /^like meera/i }))
      expect(await screen.findByRole('heading', { name: /post a trip/i })).toBeInTheDocument()
      expect(await screen.findByText("After you post, we send your like to Meera's trip.")).toBeInTheDocument()
    })

    it('a group trip says Request to join, and a full group cannot be asked', async () => {
      const group = (memberCount: number) => ({ memberCount, maxMembers: 6, genderCounts: { MALE: 0, FEMALE: memberCount, OTHER: 0 } })
      serveMember('OK', deckItem('t1', { group: group(3) }))
      const { unmount } = renderApp(ADDRESS)
      expect(await screen.findByRole('button', { name: /request to join/i })).toBeEnabled()
      unmount()
      serveMember('OK', deckItem('t1', { group: group(6) }))
      renderApp(ADDRESS)
      expect(await screen.findByRole('button', { name: /request to join/i })).toBeDisabled()
      expect(screen.getByText(/this group is full/i)).toBeInTheDocument()
    })

    it.each([
      ['WOMEN', "This trip is for women only, so you can't like it."],
      ['MEN', "This trip is for men only, so you can't like it."],
    ])('%s-only trip with a viewer it does not admit: the card shows, Like is replaced by a clear message', async (lookingFor, message) => {
      serveMember('GENDER', deckItem('t1', { group: null, lookingFor }))
      renderApp(ADDRESS)
      expect(await screen.findByRole('heading', { name: /meera nair/i })).toBeInTheDocument()
      expect(screen.getByText(message)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /like|request to join/i })).not.toBeInTheDocument()
    })

    it('OWN_TRIP says it is their trip and links to My trips', async () => {
      serveMember('OWN_TRIP')
      renderApp(ADDRESS)
      expect(await screen.findByText('This is your trip.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /my trips/i })).toHaveAttribute('href', '/trips')
    })

    it("NOT_AVAILABLE says they can't like it", async () => {
      serveMember('NOT_AVAILABLE')
      renderApp(ADDRESS)
      expect(await screen.findByText("You can't like this trip.")).toBeInTheDocument()
    })

    it('a 404 from the member route shows the no-longer-works message', async () => {
      gone('/member')
      renderApp(ADDRESS)
      expect(await screen.findByText(/this link no longer works/i)).toBeInTheDocument()
    })
  })

  it('a user with an incomplete profile sees the public card and a link to finish the profile', async () => {
    signedInAs(newUser)
    servePublic()
    renderApp(ADDRESS)
    expect(await screen.findByRole('heading', { name: /meera nair/i })).toBeInTheDocument()
    expect(screen.getByText('Complete your profile to like this trip.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /complete your profile/i })).toHaveAttribute('href', '/profile')
  })
})

describe('shareTripOnWhatsApp', () => {
  afterEach(() => vi.unstubAllEnvs())
  const trip = { id: 't9', destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' }, dateFrom: '2027-01-20', dateTo: '2027-01-24', dateFlex: 'FIXED' as const }

  it('asks for the share link, then opens wa.me with the message and the #trip= link', async () => {
    vi.stubEnv('VITE_WEB_URL', 'https://example.com/saathi')
    signedInAs(completeUser)
    let called = 0
    server.use(http.post(`${API}/trips/t9/share`, () => (called++, HttpResponse.json({ token: TOKEN }))))
    await shareTripOnWhatsApp(trip)
    expect(called).toBe(1)
    const uri = new URL(opened.mock.calls.at(-1)![0])
    expect(uri.origin + uri.pathname).toBe('https://wa.me/')
    expect(uri.searchParams.get('text')).toBe(`Mere saath chalega koi? Manali, 20–24 Jan 2027. Saathi par dekho: https://example.com/saathi/#trip=${TOKEN}`)
  })

  it('opens nothing and throws when the server refuses', async () => {
    opened.mockClear()
    server.use(http.post(`${API}/trips/t9/share`, () => HttpResponse.json({ message: 'This trip is no longer open' }, { status: 400 })))
    await expect(shareTripOnWhatsApp(trip)).rejects.toMatchObject({ status: 400 })
    expect(opened).not.toHaveBeenCalled()
  })
})
