import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from './test/setup'
import { addGuestTrip, loadGuestTrips } from './guestTrips'
import { API, completeUser, dateInDays, mockCities, myTrip, newUser, renderApp, signedInAs } from './test/utils'

const KEY = 'saathi.guestTrips'
const jaipur = { id: 1, name: 'Jaipur', state: 'Rajasthan' }
const manali = { id: 2, name: 'Manali', state: 'Himachal Pradesh' }
const goa = { id: 3, name: 'Goa', state: 'Goa' }
const saveTrip = (over = {}) => addGuestTrip({ sourceCity: jaipur, destCity: manali, dateFrom: dateInDays(30), dateTo: dateInDays(34), dateFlex: 'FIXED', mode: 'BUS', lookingFor: 'ANY', note: null, ...over })
const mainNav = () => screen.findByRole('navigation', { name: 'Main' })

/** Fails the test if a guest page asks the API for anything other than the public city list. */
function forbidApi() {
  const called = vi.fn()
  server.use(http.all(`${API}/*`, ({ request }) => (called(request.url), HttpResponse.json({}, { status: 500 }))))
  return called
}

describe('guest routes', () => {
  it.each([['/home', /plan your trip/i], ['/trips', /my trips/i], ['/trips/new', /post a trip/i], ['/browse', /browse trips/i]])('lets a guest open %s', async (path, heading) => {
    mockCities()
    renderApp(path)
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
  })

  it.each(['/search', '/requests', '/chat/x', '/notifications', '/verify', '/profile', '/settings', '/me'])('sends a guest from %s to Login with a reason', async (path) => {
    renderApp(path)
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Log in to find travellers and chat.')
  })

  it('takes a guest back to the page they wanted after logging in', async () => {
    server.use(
      http.post(`${API}/auth/otp/request`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: completeUser })),
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: 0 })),
      http.get(`${API}/requests`, () => HttpResponse.json([])),
    )
    const user = userEvent.setup()
    renderApp('/requests')
    await user.type(await screen.findByLabelText(/mobile number/i), '9876543210')
    await user.click(screen.getByRole('button', { name: /send otp/i }))
    await user.type(await screen.findByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('heading', { name: /chats/i })).toBeInTheDocument()
  })

  it('has a Main nav with Home, Trips, Find, Chats and Log in for a guest, and no account links', async () => {
    renderApp('/home')
    const nav = await mainNav()
    for (const [name, href] of [['Home', '/home'], ['Trips', '/trips'], ['Find', '/search'], ['Chats', '/requests'], ['Log in', '/login']]) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(within(nav).queryByRole('link', { name: 'Profile' })).not.toBeInTheDocument()
    for (const name of [/log out/i, /^settings$/i, /id check/i, /^notifications/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument()
    }
  })

  it.each(['/home', '/trips/new'])('still sends a signed-in user with an incomplete profile from %s to /profile', async (path) => {
    signedInAs(newUser)
    renderApp(path)
    expect(await screen.findByRole('heading', { name: /set up your profile/i })).toBeInTheDocument()
  })

  it('shows "could not reach" rather than guest mode when a stored session cannot be checked', async () => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/me`, () => HttpResponse.error()))
    renderApp('/trips')
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /my trips/i })).not.toBeInTheDocument()
  })
})

describe('guest pages', () => {
  it('Home: no name, no ID banner, shows the saved trip count and the three actions', async () => {
    saveTrip()
    saveTrip({ destCity: goa })
    const called = forbidApi()
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /plan your trip/i })).toBeInTheDocument()
    expect(screen.getByText('You have 2 trips saved on this phone.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
    expect(screen.getAllByRole('link', { name: /^my trips$/i })[0]).toHaveAttribute('href', '/trips')
    expect(screen.getByRole('link', { name: /find travellers/i })).toHaveAttribute('href', '/browse')
    expect(screen.queryByText(/verify/i)).not.toBeInTheDocument()
    expect(called).not.toHaveBeenCalled()
  })

  it('New trip: saves on the device, calls no API, and opens My trips; the 11th open trip gets the limit message', async () => {
    mockCities()
    const user = userEvent.setup()
    renderApp('/trips/new')
    expect(await screen.findByText('Saved on this phone. Log in later to find travellers.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Leaving from'), 'Ja')
    await user.click(await screen.findByRole('option', { name: 'Jaipur, Rajasthan' }))
    await user.type(screen.getByLabelText('Going to'), 'Ma')
    await user.click(await screen.findByRole('option', { name: 'Manali, Himachal Pradesh' }))
    await user.type(screen.getByLabelText('Start date'), dateInDays(10))
    await user.type(screen.getByLabelText('End date'), dateInDays(14))
    await user.type(screen.getByLabelText(/note/i), ' Early start ')
    const posted = vi.fn()
    server.use(http.post(`${API}/trips`, () => (posted(), HttpResponse.json({}, { status: 201 }))))
    await user.click(screen.getByRole('button', { name: /post trip/i }))
    expect(await screen.findByRole('heading', { name: /my trips/i })).toBeInTheDocument()
    expect(loadGuestTrips()).toMatchObject([{ sourceCity: jaipur, destCity: manali, dateFrom: dateInDays(10), dateTo: dateInDays(14), mode: 'BUS', lookingFor: 'ANY', note: 'Early start', status: 'OPEN' }])
    expect(posted).not.toHaveBeenCalled()
  })

  it('New trip: stops at 10 open guest trips', async () => {
    mockCities()
    for (let i = 0; i < 10; i++) saveTrip()
    const user = userEvent.setup()
    renderApp('/trips/new')
    await user.type(await screen.findByLabelText('Leaving from'), 'Ja')
    await user.click(await screen.findByRole('option', { name: 'Jaipur, Rajasthan' }))
    await user.type(screen.getByLabelText('Going to'), 'Ma')
    await user.click(await screen.findByRole('option', { name: 'Manali, Himachal Pradesh' }))
    await user.type(screen.getByLabelText('Start date'), dateInDays(10))
    await user.type(screen.getByLabelText('End date'), dateInDays(14))
    await user.click(screen.getByRole('button', { name: /post trip/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You already have 10 open trips')
    expect(loadGuestTrips()).toHaveLength(10)
  })

  it('My trips: lists saved trips newest first without calling the API, removes after a confirm, and invites a login', async () => {
    saveTrip({ destCity: manali })
    saveTrip({ destCity: goa })
    const called = forbidApi()
    const user = userEvent.setup()
    renderApp('/trips')
    const articles = await screen.findAllByRole('article')
    expect(articles[0]).toHaveTextContent('Jaipur → Goa')
    expect(articles[1]).toHaveTextContent('Jaipur → Manali')
    expect(within(articles[0]).getByRole('link', { name: /log in to find companions/i })).toHaveAttribute('href', '/login')
    expect(screen.getByText(/these trips are saved on this phone/i)).toBeInTheDocument()
    await user.click(within(articles[0]).getByRole('button', { name: /^remove$/i }))
    expect(screen.getByText('Remove this trip? It is only saved on this phone.')).toBeInTheDocument()
    expect(loadGuestTrips()).toHaveLength(2) // asks first
    await user.click(screen.getByRole('button', { name: /yes, remove trip/i }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(loadGuestTrips()).toHaveLength(1)
    expect(called).not.toHaveBeenCalled()
  })

  it('My trips: an empty guest list invites a first trip', async () => {
    renderApp('/trips')
    expect(await screen.findByText(/have not posted any trips/i)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /post a trip/i })[0]).toHaveAttribute('href', '/trips/new')
  })

  it('Landing: Plan a trip goes to New trip and Log in to Login', async () => {
    renderApp('/')
    expect((await screen.findAllByRole('link', { name: /plan a trip/i }))[0]).toHaveAttribute('href', '/trips/new')
    expect(screen.getAllByRole('link', { name: /^log in$/i })[0]).toHaveAttribute('href', '/login')
  })

  it.each([['an external address', '//evil.example'], ['a link back to Login', '/login'], ['not a string', 42]])('Login ignores a "from" that is %s and goes to /home', async (_name, from) => {
    signedInAs(completeUser)
    renderApp({ pathname: '/login', state: { from } })
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })
})

describe('moving guest trips into the account', () => {
  const serveMine = (mine: unknown[] = []) => server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json(mine)))

  it('posts a saved trip for a complete profile, tells the user, and empties the device', async () => {
    saveTrip()
    signedInAs(completeUser)
    serveMine()
    const posted = vi.fn()
    server.use(http.post(`${API}/trips`, () => (posted(), HttpResponse.json(myTrip('t1'), { status: 201 }))))
    renderApp('/home')
    expect(await screen.findByText('Added 1 trip to your account.')).toBeInTheDocument()
    expect(posted).toHaveBeenCalledOnce()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('waits for a new user to finish their profile and tells them on the profile page', async () => {
    saveTrip()
    signedInAs(newUser)
    const posted = vi.fn()
    server.use(http.post(`${API}/trips`, () => (posted(), HttpResponse.json({}, { status: 201 }))))
    renderApp('/profile')
    expect(await screen.findByText('You have 1 trip saved on this phone. It will be added to your account when you finish your profile.')).toBeInTheDocument()
    expect(posted).not.toHaveBeenCalled()
    expect(loadGuestTrips()).toHaveLength(1)
  })

  it('shows an alert with Try again when a trip fails, keeps it, and lists it on My trips', async () => {
    saveTrip()
    signedInAs(completeUser)
    serveMine()
    server.use(http.post(`${API}/trips`, () => HttpResponse.json({ message: 'Unknown city' }, { status: 400 })))
    renderApp('/trips')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('1 could not be added: Unknown city. They are still saved on this phone.')
    expect(within(alert).getByRole('button', { name: /try again/i })).toBeInTheDocument()
    expect(loadGuestTrips()).toHaveLength(1)
    expect(screen.getByRole('heading', { name: /saved on this phone, not yet in your account/i })).toBeInTheDocument()
  })

  it('shows the moved trip on My trips once the sync has removed it from the device', async () => {
    saveTrip()
    signedInAs(completeUser)
    let mine: unknown[] = []
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json(mine)),
      http.post(`${API}/trips`, () => ((mine = [myTrip('t1')]), HttpResponse.json(myTrip('t1'), { status: 201 }))),
    )
    renderApp('/trips')
    expect(await screen.findByText('Added 1 trip to your account.')).toBeInTheDocument()
    expect(await screen.findByRole('article', { name: 'Jaipur → Manali' })).toBeInTheDocument()
  })

  it('shows the moved trip as the next trip on Home once the sync has removed it from the device', async () => {
    saveTrip()
    signedInAs(completeUser)
    let mine: unknown[] = []
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json(mine)),
      http.post(`${API}/trips`, () => ((mine = [myTrip('t1')]), HttpResponse.json(myTrip('t1'), { status: 201 }))),
    )
    renderApp('/home')
    expect(await screen.findByText('Added 1 trip to your account.')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Find companions' })).toBeInTheDocument()
    expect(screen.queryByText('Plan your first trip')).not.toBeInTheDocument()
  })

  it('closes the notice with the Close button', async () => {
    saveTrip()
    signedInAs(completeUser)
    serveMine()
    server.use(http.post(`${API}/trips`, () => HttpResponse.json(myTrip('t1'), { status: 201 })))
    renderApp('/home')
    await screen.findByText('Added 1 trip to your account.')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Added 1 trip to your account.')).not.toBeInTheDocument()
  })
})

describe('guest trips and the session', () => {
  it('log out removes trips that failed to sync', async () => {
    signedInAs(completeUser)
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
      http.post(`${API}/trips`, () => HttpResponse.json({ message: 'Unknown city' }, { status: 400 })),
      http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
    )
    saveTrip()
    renderApp('/me')
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: /log out/i }))
    await screen.findByRole('heading', { name: /log in/i })
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('an expired session clears guest trips too, so the next person on a shared phone does not upload them', async () => {
    saveTrip()
    localStorage.setItem('saathi.refreshToken', 'stored')
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
    )
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument() // the ended session is shown once
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('a deliberate log out does not remember the page, so the next login lands on Home', async () => {
    signedInAs(completeUser)
    server.use(
      http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${API}/auth/otp/request`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: completeUser })),
    )
    const user = userEvent.setup()
    renderApp('/me')
    await user.click(await screen.findByRole('button', { name: /log out/i }))
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(screen.queryByText('Log in to find travellers and chat.')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText(/mobile number/i), '9876543210')
    await user.click(screen.getByRole('button', { name: /send otp/i }))
    await user.type(await screen.findByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })
})
