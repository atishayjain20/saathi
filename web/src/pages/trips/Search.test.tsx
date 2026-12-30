import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { API, completeUser, deckItem, myTrip, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

type User = ReturnType<typeof userEvent.setup>

/** Serve my trips and one deck per trip. Returns what the browser asked and swiped. */
function serveDeck(items: unknown[] = [deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' })], extra: { hasMore?: boolean; trips?: unknown[] } = {}) {
  const seen = { deckUrls: [] as URL[], swipes: [] as { url: string; body: Record<string, unknown> }[] }
  server.use(
    http.get(`${API}/trips/mine`, () => HttpResponse.json(extra.trips ?? [myTrip('t1')])),
    http.get(`${API}/trips/:id/deck`, ({ request }) => {
      seen.deckUrls.push(new URL(request.url))
      return HttpResponse.json({ items, hasMore: extra.hasMore ?? false })
    }),
    http.post(`${API}/trips/:id/swipes`, async ({ request }) => {
      seen.swipes.push({ url: new URL(request.url).pathname, body: (await request.json()) as Record<string, unknown> })
      return HttpResponse.json({ matched: false }, { status: 201 })
    }),
  )
  return seen
}
const swipeAnswer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })
const topCard = (name = 'Meera Nair') => screen.findByRole('article', { name })

describe('Find travellers (deck)', () => {
  beforeEach(() => signedInAs(completeUser))

  describe('picking a trip', () => {
    it('with no open trip shows Browse (with a way to post a trip), and asks for no deck', async () => {
      const asked = vi.fn()
      server.use(
        http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t0', { status: 'CLOSED' }), myTrip('t9', { dateFrom: '2020-01-01', dateTo: '2020-01-05' })])),
        http.get(`${API}/trips/:id/deck`, () => (asked(), HttpResponse.json({ items: [], hasMore: false }))),
      )
      renderApp('/search')
      expect(await screen.findByLabelText('Going to')).toBeInTheDocument()
      expect(screen.queryByText('Post your trip to start matching')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: /post a trip/i })).toHaveAttribute('href', '/trips/new')
      expect(asked).not.toHaveBeenCalled()
    })

    it('opens the deck of the first open trip, and lists only open trips in the picker', async () => {
      const seen = serveDeck([deckItem('d1')], { trips: [myTrip('t0', { status: 'CLOSED' }), myTrip('t1'), myTrip('t2', { destCity: { id: 4, name: 'Goa', state: 'Goa' } })] })
      renderApp('/search')
      await topCard()
      expect(new URL(seen.deckUrls[0]).pathname).toBe('/trips/t1/deck')
      expect(seen.deckUrls[0].searchParams.has('after')).toBe(false)
      const picker = screen.getByLabelText('Your trip')
      expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['t1', 't2'])
    })

    it('follows ?trip= in the address and falls back to the first open trip when it is not one', async () => {
      const seen = serveDeck([deckItem('d1')], { trips: [myTrip('t1'), myTrip('t2')] })
      renderApp('/search?trip=t2')
      await topCard()
      expect(new URL(seen.deckUrls[0]).pathname).toBe('/trips/t2/deck')
    })

    it('falls back when ?trip= names a trip that is not open', async () => {
      const seen = serveDeck([deckItem('d1')], { trips: [myTrip('t1'), myTrip('t3', { status: 'CLOSED' })] })
      renderApp('/search?trip=t3')
      await topCard()
      expect(new URL(seen.deckUrls[0]).pathname).toBe('/trips/t1/deck')
    })

    it('loads the other trip\'s deck when the picker changes', async () => {
      const seen = serveDeck([deckItem('d1')], { trips: [myTrip('t1'), myTrip('t2')] })
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.selectOptions(screen.getByLabelText('Your trip'), 't2')
      await vi.waitFor(() => expect(seen.deckUrls.map((u) => u.pathname)).toEqual(['/trips/t1/deck', '/trips/t2/deck']))
    })

    it('shows an error with Try again when the trips cannot be loaded', async () => {
      server.use(http.get(`${API}/trips/mine`, () => HttpResponse.error()))
      renderApp('/search')
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
    })

    it('shows the server message and Try again when the deck cannot be loaded', async () => {
      server.use(
        http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1')])),
        http.get(`${API}/trips/:id/deck`, () => swipeAnswer(400, 'This trip is no longer open')),
      )
      renderApp('/search')
      expect(await screen.findByRole('alert')).toHaveTextContent('This trip is no longer open')
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
    })
  })

  it('closes the swipe tip with the Close button and keeps it closed', async () => {
    serveDeck()
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    expect(screen.getByText(/swipe right to like/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close tip' }))
    expect(screen.queryByText(/swipe right to like/i)).not.toBeInTheDocument()
    expect(localStorage.getItem('saathi.deckTipSeen')).toBe('yes')
  })

  describe('the card', () => {
    it('shows photo, name, age, Verified, their route and dates, and mode on the card', async () => {
      serveDeck([deckItem('d1', { note: 'Window seat please' })])
      renderApp('/search')
      const card = await topCard()
      expect(within(card).getByRole('img', { name: /meera nair/i })).toHaveAttribute('src', `${API}/photos/d1.jpg`)
      for (const text of ['Meera Nair, 29', 'Jaipur → Manali', '20 Jan 2027 to 24 Jan 2027', 'Bus']) {
        expect(card).toHaveTextContent(text)
      }
      expect(within(card).getByRole('img', { name: 'Verified' })).toBeInTheDocument()
    })

    it('shows the average rating beside the name as text, on the card, in the profile sheet and in the list row, and nothing without one', async () => {
      serveDeck([deckItem('d1', {}, { rating: { average: 4.6, count: 5 } }), deckItem('d2', {}, { name: 'Kabir Shah', rating: null })])
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      expect(within(card).getByText('4.6 stars from 5 reviews')).toBeInTheDocument()
      expect(card).toHaveTextContent('★ 4.6 (5)')
      await user.click(within(card).getByRole('button', { name: 'About Meera Nair' }))
      expect(within(await screen.findByRole('dialog', { name: 'Meera Nair' })).getByText('4.6 stars from 5 reviews')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Close' }))
      await user.click(screen.getByRole('button', { name: 'List' }))
      const rows = within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')
      expect(within(rows[0]).getByText('4.6 stars from 5 reviews')).toBeInTheDocument()
      expect(rows[1]).not.toHaveTextContent(/stars from/)
    })

    it('puts gender, home city, languages, bio and the note in the profile sheet behind "About"', async () => {
      serveDeck([deckItem('d1', { note: 'Window seat please' })])
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      expect(card).not.toHaveTextContent('Love hill stations and chai.')
      await user.click(within(card).getByRole('button', { name: 'About Meera Nair' }))
      const sheet = await screen.findByRole('dialog', { name: 'Meera Nair' })
      for (const text of ['29, Female', 'Jaipur → Manali', 'English, Hindi', 'Pune, Maharashtra', 'Love hill stations and chai.', 'Window seat please']) {
        expect(sheet).toHaveTextContent(text)
      }
      await user.click(within(sheet).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(within(card).getByRole('button', { name: 'About Meera Nair' })).toHaveFocus()
    })

    describe('profile details', () => {
      const details = {
        travelStyle: 'MID_RANGE',
        sleepHabit: 'EARLY_RISER',
        smoking: 'NO',
        drinking: 'SOMETIMES',
        interests: ['TREKKING', 'FOOD', 'CAMPING'],
        prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }, { promptId: 'FUTURE_KEY', answer: 'Hidden' }],
        instagramLinked: true,
      }

      it('shows "N in common" on the card and in the list row, and nothing at 0', async () => {
        serveDeck([deckItem('d1', { inCommon: 2 }), deckItem('d2', { inCommon: 0 }, { name: 'Kabir Shah' })])
        const user = userEvent.setup()
        renderApp('/search')
        const card = await topCard()
        expect(within(card).getByText('2 in common')).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'List' }))
        const rows = within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')
        expect(within(rows[0]).getByText('2 in common')).toBeInTheDocument()
        expect(rows[1]).not.toHaveTextContent('in common')
      })

      it('keeps habits, prompts and Instagram off the photo front', async () => {
        serveDeck([deckItem('d1', { inCommon: 1 }, details)])
        renderApp('/search')
        const card = await topCard()
        for (const text of ['Doesn\'t smoke', 'Spiti in winter', 'Instagram linked']) expect(card).not.toHaveTextContent(text)
      })

      it('shows habits, interests with the shared ones marked, prompts and "Instagram linked" in the profile sheet', async () => {
        signedInAs({ ...completeUser, interests: ['FOOD', 'TREKKING'] })
        serveDeck([deckItem('d1', { inCommon: 2 }, details)])
        const user = userEvent.setup()
        renderApp('/search')
        await user.click(within(await topCard()).getByRole('button', { name: 'About Meera Nair' }))
        const sheet = await screen.findByRole('dialog', { name: 'Meera Nair' })
        expect(sheet).toHaveTextContent("Mid-range · Early riser · Doesn't smoke · Drinks sometimes")
        const interests = within(within(sheet).getByRole('list', { name: 'Interests' })).getAllByRole('listitem')
        expect(interests.map((i) => i.textContent)).toEqual(['Trekking, in common', 'Food, in common', 'Camping']) // shared ones first, then the rest, each in the owner's order
        expect(within(sheet).queryByLabelText('Camping, in common')).not.toBeInTheDocument()
        expect(sheet).toHaveTextContent('My dream trip is…')
        expect(sheet).toHaveTextContent('Spiti in winter')
        expect(sheet).not.toHaveTextContent('Hidden') // a prompt this build does not know
        expect(sheet).toHaveTextContent('Instagram linked')
        expect(sheet).not.toHaveTextContent('@')
      })

      it('shows an interest key this build does not know as the raw key, and leaves out empty details', async () => {
        serveDeck([deckItem('d1', {}, { interests: ['SKYDIVING'] })])
        const user = userEvent.setup()
        renderApp('/search')
        await user.click(within(await topCard()).getByRole('button', { name: 'About Meera Nair' }))
        const sheet = await screen.findByRole('dialog', { name: 'Meera Nair' })
        expect(within(sheet).getByRole('listitem')).toHaveTextContent('SKYDIVING')
        expect(sheet).not.toHaveTextContent('Instagram linked')
        expect(sheet).not.toHaveTextContent('·')
      })

      it('shows the same details in the list row', async () => {
        signedInAs({ ...completeUser, interests: ['FOOD'] })
        serveDeck([deckItem('d1', {}, details)])
        const user = userEvent.setup()
        renderApp('/search')
        await topCard()
        await user.click(screen.getByRole('button', { name: 'List' }))
        const row = screen.getByRole('list', { name: 'Travellers' }).querySelector('[data-deck-item]') as HTMLElement
        expect(row).toHaveTextContent("Mid-range · Early riser · Doesn't smoke · Drinks sometimes")
        expect(row).toHaveTextContent('Food, in common')
        expect(row).toHaveTextContent('Spiti in winter')
        expect(row).toHaveTextContent('Instagram linked')
      })
    })

    it('leaves out Verified, bio and languages when missing, and shows "Unnamed user" for no name', async () => {
      serveDeck([deckItem('d1', {}, { name: null, verified: false, bio: null, languages: [], homeCity: null })])
      renderApp('/search')
      const card = await topCard('Unnamed user')
      expect(within(card).queryByRole('img', { name: 'Verified' })).not.toBeInTheDocument()
      expect(card).not.toHaveTextContent(/speaks/i)
      expect(card).not.toHaveTextContent(/^about|about unnamed/i)
    })

    it('shows one card at a time, with Skip and Like buttons named after the person, always visible', async () => {
      serveDeck()
      renderApp('/search')
      await topCard()
      expect(screen.getAllByRole('article')).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Skip Meera Nair' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Like Meera Nair' })).toBeEnabled()
    })
  })

  describe('the card behind', () => {
    it('peeks the next traveller behind the top card, hidden from assistive tech', async () => {
      serveDeck()
      renderApp('/search')
      await topCard()
      const peek = document.querySelector('[aria-hidden="true"][inert]')!
      expect(peek).not.toBeNull()
      expect(peek.querySelector('img')).toHaveAttribute('src', `${API}/photos/d2.jpg`)
    })

    it('shows the match screen with the match\'s photo next to your own', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: true, requestId: 'r9' }, { status: 201 })))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      const dialog = await screen.findByRole('dialog', { name: "It's a match!" })
      expect(within(dialog).getByRole('img', { name: 'Photo of Meera Nair' })).toHaveAttribute('src', `${API}/photos/d1.jpg`)
      expect(within(dialog).getByRole('img', { name: 'Photo of Asha Rao' })).toHaveAttribute('src', completeUser.photoUrl)
    })

    it('plays confetti that screen readers skip, and focus still lands on Start chatting', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: true, requestId: 'r9' }, { status: 201 })))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      const dialog = await screen.findByRole('dialog', { name: "It's a match!" })
      const confetti = document.querySelector('[data-confetti]')!
      expect(confetti).toHaveAttribute('aria-hidden', 'true')
      expect(confetti.children.length).toBeGreaterThan(0)
      expect(within(dialog).getAllByRole('button')).toHaveLength(1)
      await vi.waitFor(() => expect(within(dialog).getByRole('link', { name: 'Start chatting' })).toHaveFocus()) // the dialog moves focus after it renders
    })
  })

  describe('skip', () => {
    it('posts PASS for that trip pair, shows the next card, announces it, and moves focus to the next card', async () => {
      const seen = serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      const next = await topCard('Kabir Shah')
      expect(seen.swipes).toEqual([{ url: '/trips/t1/swipes', body: { targetTripId: 'd1', action: 'PASS' } }])
      await vi.waitFor(() => expect(next).toHaveFocus()) // focus moves just after the card renders
      expect(screen.getByText('Skipped Meera Nair')).toBeInTheDocument()
      expect(screen.getByText('Skipped Meera Nair').closest('[aria-live="polite"]')).not.toBeNull()
      expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument()
    })

    it('puts the card back and says why when the skip cannot be saved', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => swipeAnswer(500, 'Could not save your swipe')))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your swipe')
      expect(await topCard('Meera Nair')).toBeInTheDocument()
    })
  })

  describe('like', () => {
    it('posts LIKE and moves on without telling the person', async () => {
      const seen = serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      await topCard('Kabir Shah')
      expect(seen.swipes).toEqual([{ url: '/trips/t1/swipes', body: { targetTripId: 'd1', action: 'LIKE' } }])
      expect(screen.getByText('Liked Meera Nair')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('a mutual like shows "It\'s a match!" with Start chatting and Keep swiping', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: true, requestId: 'r9' }, { status: 201 })))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      const dialog = await screen.findByRole('dialog', { name: "It's a match!" })
      expect(dialog).toHaveTextContent('Meera Nair')
      expect(within(dialog).getByRole('link', { name: 'Start chatting' })).toHaveAttribute('href', '/chat/r9')
      expect(screen.getByText("It's a match with Meera Nair")).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Keep swiping' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(await topCard('Kabir Shah')).toBeInTheDocument()
    })

    it('Start chatting leads to the chat', async () => {
      serveDeck()
      server.use(
        http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: true, requestId: 'r9' }, { status: 201 })),
        http.get(`${API}/requests/r9`, () => HttpResponse.json({ ...requestWithOther(), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
        http.get(`${API}/requests/r9/messages`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      await user.click(await screen.findByRole('link', { name: 'Start chatting' }))
      expect(await screen.findByRole('heading', { name: /^Meera Nair/ })).toBeInTheDocument()
    })

    it('for an unverified user keeps the card, says to verify, and links to /verify', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, async ({ request }) => (((await request.clone().json()) as { action: string }).action === 'LIKE' ? swipeAnswer(403, 'Verify your ID before liking') : HttpResponse.json({ matched: false }, { status: 201 }))))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Verify your ID to like travellers')
      expect(within(alert).getByRole('link', { name: /verify/i })).toHaveAttribute('href', '/verify')
      expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
      // Skipping still works.
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(await topCard('Kabir Shah')).toBeInTheDocument()
    })

    it('shows the daily limit message and keeps the card on 429', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => swipeAnswer(429, 'You have liked too many trips today')))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('You have liked too many trips today')
      expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
    })

    it.each([
      [404, 'Trip not found'],
      [409, 'You already swiped this trip'],
    ])('on %i drops the card (it is no longer in the deck) and says so', async (status, message) => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => swipeAnswer(status, message)))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      expect(await topCard('Kabir Shah')).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(/no longer available/i)
    })

    it('disables both buttons while a like is being saved, so nothing is sent twice', async () => {
      serveDeck()
      const posted = vi.fn()
      server.use(http.post(`${API}/trips/:id/swipes`, async () => (posted(), await delay(100), HttpResponse.json({ matched: false }, { status: 201 }))))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      expect(screen.getByRole('button', { name: 'Like Meera Nair' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Skip Meera Nair' })).toBeDisabled()
      await topCard('Kabir Shah')
      expect(posted).toHaveBeenCalledTimes(1)
    })
  })

  describe('undo', () => {
    async function skipFirst(user: User) {
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      await topCard('Kabir Shah')
    }

    it('shows Undo only after a skip; it restores the card the server returns, and the button goes away', async () => {
      serveDeck()
      const undone = vi.fn()
      server.use(http.post(`${API}/trips/t1/swipes/undo`, () => (undone(), HttpResponse.json({ item: deckItem('d1') }))))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
      await skipFirst(user)
      await user.click(screen.getByRole('button', { name: /undo skip/i }))
      expect(await topCard('Meera Nair')).toBeInTheDocument()
      expect(undone).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
      expect(screen.getByText('Brought back Meera Nair')).toBeInTheDocument()
    })

    it('does not offer Undo after a like', async () => {
      serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      await topCard('Kabir Shah')
      expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
    })

    it('says so when the skipped traveller has left the deck (item null) and restores nothing', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/t1/swipes/undo`, () => HttpResponse.json({ item: null })))
      const user = userEvent.setup()
      renderApp('/search')
      await skipFirst(user)
      await user.click(screen.getByRole('button', { name: /undo skip/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/no longer available/i)
      expect(screen.getByRole('article', { name: 'Kabir Shah' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
    })

    it('shows the server message on 409 "Nothing to undo"', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/t1/swipes/undo`, () => swipeAnswer(409, 'Nothing to undo')))
      const user = userEvent.setup()
      renderApp('/search')
      await skipFirst(user)
      await user.click(screen.getByRole('button', { name: /undo skip/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to undo')
    })

    it('undoes several skips one after another, newest first', async () => {
      serveDeck([deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' }), deckItem('d3', {}, { name: 'Anita Roy' })])
      let n = 0
      server.use(http.post(`${API}/trips/t1/swipes/undo`, () => HttpResponse.json({ item: n++ === 0 ? deckItem('d2', {}, { name: 'Kabir Shah' }) : deckItem('d1') })))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      await user.click(await screen.findByRole('button', { name: 'Skip Kabir Shah' }))
      await topCard('Anita Roy')
      await user.click(screen.getByRole('button', { name: /undo skip/i }))
      expect(await topCard('Kabir Shah')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /undo skip/i }))
      expect(await topCard('Meera Nair')).toBeInTheDocument()
    })
  })

  describe('end of the deck', () => {
    it('says "No more travellers for this trip right now", with Undo when a skip can be undone', async () => {
      serveDeck([deckItem('d1')])
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      expect(screen.queryByText(/no more travellers/i)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(await screen.findByText('No more travellers for this trip right now')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /undo skip/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^(skip|like)/i })).not.toBeInTheDocument()
    })

    it('has no Undo when the last card was liked', async () => {
      serveDeck([deckItem('d1')])
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      expect(await screen.findByText('No more travellers for this trip right now')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
    })

    it('says it right away for an empty deck', async () => {
      serveDeck([])
      renderApp('/search')
      expect(await screen.findByText('No more travellers for this trip right now')).toBeInTheDocument()
    })
  })

  describe('paging', () => {
    it('asks for the next page after the last card held, without duplicates, as the stack runs low', async () => {
      const urls: URL[] = []
      server.use(
        http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1')])),
        http.get(`${API}/trips/:id/deck`, ({ request }) => {
          const url = new URL(request.url)
          urls.push(url)
          return url.searchParams.get('after') === 'd2'
            ? HttpResponse.json({ items: [deckItem('d2', {}, { name: 'Kabir Shah' }), deckItem('d3', {}, { name: 'Anita Roy' })], hasMore: false })
            : HttpResponse.json({ items: [deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' })], hasMore: true })
        }),
        http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: false }, { status: 201 })),
      )
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await vi.waitFor(() => expect(urls.map((u) => u.searchParams.get('after'))).toEqual([null, 'd2']))
      for (const name of ['Meera Nair', 'Kabir Shah']) await user.click(await screen.findByRole('button', { name: `Skip ${name}` }))
      expect(await topCard('Anita Roy')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Skip Anita Roy' }))
      expect(await screen.findByText('No more travellers for this trip right now')).toBeInTheDocument()
      expect(urls).toHaveLength(2)
    })
  })

  describe('list view', () => {
    it('toggles to a list of the same items without asking again, each row with Skip and Like', async () => {
      const seen = serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      expect(screen.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true')
      await user.click(screen.getByRole('button', { name: 'List' }))
      expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true')
      const rows = within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')
      expect(rows).toHaveLength(2)
      expect(rows[0]).toHaveTextContent('Meera Nair')
      expect(rows[0]).toHaveTextContent('Jaipur → Manali')
      expect(within(rows[1]).getByRole('button', { name: 'Skip Kabir Shah' })).toBeInTheDocument()
      expect(within(rows[1]).getByRole('button', { name: 'Like Kabir Shah' })).toBeInTheDocument()
      expect(seen.deckUrls).toHaveLength(1)
      await user.click(screen.getByRole('button', { name: 'Cards' }))
      expect(await topCard()).toBeInTheDocument()
    })

    it('acting on a row swipes that trip, removes the row and moves focus to the next row', async () => {
      const seen = serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'List' }))
      await user.click(screen.getByRole('button', { name: 'Like Kabir Shah' }))
      await vi.waitFor(() => expect(within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')).toHaveLength(1))
      expect(seen.swipes).toEqual([{ url: '/trips/t1/swipes', body: { targetTripId: 'd2', action: 'LIKE' } }])
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(await screen.findByText('No more travellers for this trip right now')).toBeInTheDocument()
    })

    it('shows the match screen from the list too', async () => {
      serveDeck()
      server.use(http.post(`${API}/trips/:id/swipes`, () => HttpResponse.json({ matched: true, requestId: 'r7' }, { status: 201 })))
      const user = userEvent.setup()
      renderApp('/search')
      await topCard()
      await user.click(screen.getByRole('button', { name: 'List' }))
      await user.click(screen.getByRole('button', { name: 'Like Meera Nair' }))
      expect(await screen.findByRole('link', { name: 'Start chatting' })).toHaveAttribute('href', '/chat/r7')
    })
  })

  describe('swiping with the finger or mouse', () => {
    const drag = (card: HTMLElement, from: number, to: number, ms = 400) => {
      let now = 1000
      vi.spyOn(performance, 'now').mockImplementation(() => now)
      fireEvent.pointerDown(card, { clientX: from, clientY: 300, pointerId: 1, button: 0 })
      now += ms / 2
      fireEvent.pointerMove(card, { clientX: (from + to) / 2, clientY: 300, pointerId: 1 })
      now += ms / 2
      fireEvent.pointerMove(card, { clientX: to, clientY: 300, pointerId: 1 })
      fireEvent.pointerUp(card, { clientX: to, clientY: 300, pointerId: 1 })
    }

    it('dragging right past 100px likes', async () => {
      const seen = serveDeck()
      renderApp('/search')
      drag(await topCard(), 100, 230)
      await topCard('Kabir Shah')
      expect(seen.swipes[0].body).toEqual({ targetTripId: 'd1', action: 'LIKE' })
    })

    it('dragging left past 100px skips', async () => {
      const seen = serveDeck()
      renderApp('/search')
      drag(await topCard(), 230, 100)
      await topCard('Kabir Shah')
      expect(seen.swipes[0].body).toEqual({ targetTripId: 'd1', action: 'PASS' })
    })

    it('a short, slow drag snaps back and swipes nothing', async () => {
      const seen = serveDeck()
      renderApp('/search')
      const card = await topCard()
      drag(card, 100, 160, 600)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(seen.swipes).toHaveLength(0)
      expect(card.style.transform).not.toMatch(/translateX\(-?[1-9]/)
      expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
    })

    it('a fast flick of less than 100px still counts', async () => {
      const seen = serveDeck()
      renderApp('/search')
      drag(await topCard(), 100, 170, 60)
      await topCard('Kabir Shah')
      expect(seen.swipes[0].body.action).toBe('LIKE')
    })

    it('follows the finger while dragging: the card moves and tilts', async () => {
      serveDeck()
      renderApp('/search')
      const card = await topCard()
      fireEvent.pointerDown(card, { clientX: 100, clientY: 300, pointerId: 1, button: 0 })
      fireEvent.pointerMove(card, { clientX: 160, clientY: 300, pointerId: 1 })
      expect(card.style.transform).toContain('translateX(60px)')
      expect(card.style.transform).toMatch(/rotate\(/)
      fireEvent.pointerCancel(card, { pointerId: 1 })
      expect(card.style.transform).not.toContain('translateX(60px)')
    })

    it('shows a LIKE stamp that fades in with a rightward drag, and SKIP at full strength at -100px', async () => {
      serveDeck()
      renderApp('/search')
      const card = await topCard()
      const stamp = (label: string) => within(card).getByText(label)
      fireEvent.pointerDown(card, { clientX: 200, clientY: 300, pointerId: 1, button: 0 })
      fireEvent.pointerMove(card, { clientX: 250, clientY: 300, pointerId: 1 })
      expect(stamp('LIKE')).toHaveAttribute('aria-hidden', 'true')
      expect(stamp('LIKE').style.opacity).toBe('0.5')
      expect(stamp('SKIP').style.opacity).toBe('0')
      fireEvent.pointerMove(card, { clientX: 100, clientY: 300, pointerId: 1 })
      expect(stamp('SKIP').style.opacity).toBe('1')
      expect(stamp('LIKE').style.opacity).toBe('0')
      fireEvent.pointerCancel(card, { pointerId: 1 })
    })

    const stubMotion = (reduce: boolean) =>
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('prefers-reduced-motion: reduce'), media: query, addEventListener() {}, removeEventListener() {} }))

    it('flies the card off when a button is pressed', async () => {
      stubMotion(false)
      serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(card.style.transform).toMatch(/translateX\(-/)
      await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument())
    })

    it('does not fly or tilt the card when the person prefers reduced motion', async () => {
      stubMotion(true)
      serveDeck()
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
      expect(card.style.transform).not.toMatch(/translateX\(-/)
      expect(card.style.transition).toBe('none')
      fireEvent.pointerDown(await topCard('Kabir Shah'), { clientX: 100, clientY: 300, pointerId: 1, button: 0 })
      fireEvent.pointerMove(screen.getByRole('article', { name: 'Kabir Shah' }), { clientX: 160, clientY: 300, pointerId: 1 })
      expect(screen.getByRole('article', { name: 'Kabir Shah' }).style.transform).not.toMatch(/rotate\(/)
    })

    it('arrow keys on the focused card skip and like', async () => {
      const seen = serveDeck([deckItem('d1'), deckItem('d2', {}, { name: 'Kabir Shah' }), deckItem('d3', {}, { name: 'Anita Roy' })])
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      card.focus()
      await user.keyboard('{ArrowLeft}')
      await topCard('Kabir Shah')
      await user.keyboard('{ArrowRight}')
      await topCard('Anita Roy')
      expect(seen.swipes.map((s) => s.body.action)).toEqual(['PASS', 'LIKE'])
    })
  })

  describe('the ⋯ menu on a card', () => {
    it('Report opens the shared report dialog for that person', async () => {
      serveDeck()
      let body: unknown
      server.use(http.post(`${API}/reports`, async ({ request }) => ((body = await request.json()), new HttpResponse(null, { status: 201 }))))
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      await user.click(within(card).getByRole('button', { name: 'More' }))
      await user.click(within(card).getByRole('button', { name: 'Report' }))
      const dialog = await screen.findByRole('dialog', { name: /report meera nair/i })
      await user.selectOptions(within(dialog).getByLabelText('Reason'), 'SPAM')
      await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
      await within(dialog).findByRole('status')
      expect(body).toEqual({ reportedUserId: 'owner-d1', reason: 'SPAM' })
    })

    it('Block asks first, blocks the person and removes all their cards', async () => {
      serveDeck([deckItem('d1'), deckItem('d4', {}, { id: 'owner-d1' }), deckItem('d2', {}, { name: 'Kabir Shah' })])
      let body: unknown
      server.use(http.post(`${API}/blocks`, async ({ request }) => ((body = await request.json()), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/search')
      const card = await topCard()
      await user.click(within(card).getByRole('button', { name: 'More' }))
      await user.click(within(card).getByRole('button', { name: 'Block' }))
      const dialog = await screen.findByRole('dialog', { name: /block meera nair/i })
      expect(body).toBeUndefined()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, block' }))
      expect(await topCard('Kabir Shah')).toBeInTheDocument()
      expect(body).toEqual({ userId: 'owner-d1' })
      expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument()
    })
  })
})

function requestWithOther() {
  return {
    id: 'r9',
    status: 'ACCEPTED',
    createdAt: '2027-01-05T10:00:00.000Z',
    trip: { id: 't1', sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' }, destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' }, dateFrom: '2027-01-20', dateTo: '2027-01-24', mode: 'BUS' },
    otherUser: { id: 'o1', name: 'Meera Nair', age: 29, gender: 'FEMALE', photoUrl: null, verified: true },
    unreadCount: 0,
  }
}

describe('Find travellers: group trips', () => {
  beforeEach(() => signedInAs(completeUser))
  const group = (over: Record<string, unknown> = {}) => ({ memberCount: 3, maxMembers: 6, genderCounts: { FEMALE: 2, MALE: 1, OTHER: 0 }, ...over })
  const groupCard = (over: Record<string, unknown> = {}) => deckItem('g1', { group: group(over) })
  const joinAnswer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })
  /** Serve the join route; returns what the browser sent to it. */
  function serveJoin() {
    const sent: { url: string; body: Record<string, unknown> }[] = []
    server.use(
      http.post(`${API}/trips/:id/join-requests`, async ({ request }) => {
        sent.push({ url: new URL(request.url).pathname, body: (await request.json()) as Record<string, unknown> })
        return HttpResponse.json({ status: 'PENDING' }, { status: 201 })
      }),
    )
    return sent
  }

  it('shows "Group · 3 of 6 · 2 women, 1 man" on the card, and "Request to join" in place of Like', async () => {
    serveDeck([groupCard()])
    renderApp('/search')
    const card = await topCard()
    expect(card).toHaveTextContent('Group · 3 of 6 · 2 women, 1 man')
    expect(screen.getByRole('button', { name: "Request to join Meera Nair's group" })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Skip Meera Nair' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Like Meera Nair' })).not.toBeInTheDocument()
  })

  it('shows no group line, and Like as before, on a solo card', async () => {
    serveDeck([deckItem('d1', { group: null })])
    renderApp('/search')
    expect(await topCard()).not.toHaveTextContent(/Group ·/)
    expect(screen.getByRole('button', { name: 'Like Meera Nair' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /request to join/i })).not.toBeInTheDocument()
  })

  it('"Request to join" posts the join request (not a like), removes the card and says the host will decide', async () => {
    const seen = serveDeck([groupCard(), deckItem('d2', {}, { name: 'Kabir Shah' })])
    const sent = serveJoin()
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: "Request to join Meera Nair's group" }))
    expect(await topCard('Kabir Shah')).toBeInTheDocument()
    expect(sent).toEqual([{ url: '/trips/t1/join-requests', body: { targetTripId: 'g1' } }])
    expect(seen.swipes).toEqual([])
    expect(screen.getByText('Request sent. Meera Nair will decide.')).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument()
  })

  it('a right swipe (ArrowRight) on a group card sends the join request', async () => {
    serveDeck([groupCard(), deckItem('d2', {}, { name: 'Kabir Shah' })])
    const sent = serveJoin()
    const user = userEvent.setup()
    renderApp('/search')
    const card = await topCard()
    card.focus()
    await user.keyboard('{ArrowRight}')
    expect(await topCard('Kabir Shah')).toBeInTheDocument()
    expect(sent).toHaveLength(1)
  })

  it('skips a group card with a normal PASS', async () => {
    const seen = serveDeck([groupCard(), deckItem('d2', {}, { name: 'Kabir Shah' })])
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: 'Skip Meera Nair' }))
    await topCard('Kabir Shah')
    expect(seen.swipes).toEqual([{ url: '/trips/t1/swipes', body: { targetTripId: 'g1', action: 'PASS' } }])
  })

  it('a full group says "Group full" and offers Skip only, also for the keyboard', async () => {
    serveDeck([groupCard({ memberCount: 6 })])
    const sent = serveJoin()
    const user = userEvent.setup()
    renderApp('/search')
    const card = await topCard()
    expect(card).toHaveTextContent('Group full')
    expect(screen.getByRole('button', { name: 'Skip Meera Nair' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /request to join/i })).not.toBeInTheDocument()
    card.focus()
    await user.keyboard('{ArrowRight}')
    expect(sent).toEqual([])
    expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
  })

  it('for an unverified user keeps the card, says to verify and links to /verify', async () => {
    serveDeck([groupCard()])
    server.use(http.post(`${API}/trips/:id/join-requests`, () => joinAnswer(403, 'Verify your ID before asking to join')))
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: "Request to join Meera Nair's group" }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Verify your ID to ask to join')
    expect(within(alert).getByRole('link', { name: /verify/i })).toHaveAttribute('href', '/verify')
    expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
  })

  it.each([
    [404, 'Trip not found'],
    [409, 'This group is full'],
  ])('on %i drops the card and says "That group is no longer available."', async (status, message) => {
    serveDeck([groupCard(), deckItem('d2', {}, { name: 'Kabir Shah' })])
    server.use(http.post(`${API}/trips/:id/join-requests`, () => joinAnswer(status, message)))
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: "Request to join Meera Nair's group" }))
    expect(await topCard('Kabir Shah')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('That group is no longer available.')
  })

  it('shows the daily limit and keeps the card on 429', async () => {
    serveDeck([groupCard()])
    server.use(http.post(`${API}/trips/:id/join-requests`, () => joinAnswer(429, 'You have sent too many join requests today')))
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: "Request to join Meera Nair's group" }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You have sent too many join requests today. Try again tomorrow.')
    expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
  })

  it('the list view shows the same line and the same request button', async () => {
    serveDeck([groupCard(), deckItem('d2', {}, { name: 'Kabir Shah' })])
    const sent = serveJoin()
    const user = userEvent.setup()
    renderApp('/search')
    await topCard()
    await user.click(screen.getByRole('button', { name: 'List' }))
    const [first, second] = within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')
    expect(first).toHaveTextContent('Group · 3 of 6 · 2 women, 1 man')
    expect(second).not.toHaveTextContent('Group ·')
    await user.click(within(first).getByRole('button', { name: "Request to join Meera Nair's group" }))
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await vi.waitFor(() => expect(screen.queryByText('Group · 3 of 6 · 2 women, 1 man')).not.toBeInTheDocument())
  })

  it('names the group in the profile sheet', async () => {
    serveDeck([groupCard()])
    const user = userEvent.setup()
    renderApp('/search')
    await user.click(within(await topCard()).getByRole('button', { name: 'About Meera Nair' }))
    expect(await screen.findByRole('dialog', { name: 'Meera Nair' })).toHaveTextContent('Group · 3 of 6 · 2 women, 1 man')
  })

  describe('when my own trip is a group trip', () => {
    it('opens the deck of a solo trip first, not the group trip', async () => {
      const seen = serveDeck([deckItem('d1')], { trips: [myTrip('t1', { group: { memberCount: 2, pendingCount: 0 } }), myTrip('t2')] })
      renderApp('/search')
      await topCard()
      expect(seen.deckUrls[0].pathname).toBe('/trips/t2/deck')
    })

    it('explains why there is no deck, suggests a solo trip, and asks the server for no deck', async () => {
      const seen = serveDeck([], { trips: [myTrip('t1', { group: { memberCount: 2, pendingCount: 0 } })] })
      renderApp('/search')
      expect(await screen.findByText(/your group trip has no deck/i)).toBeInTheDocument()
      expect(screen.getByText(/people ask to join your group, and you approve each one/i)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Post a solo trip' })).toHaveAttribute('href', '/trips/new')
      expect(screen.getByRole('link', { name: 'Open group' })).toHaveAttribute('href', '/groups/t1')
      expect(seen.deckUrls).toEqual([])
    })
  })
})

describe('Find travellers: trips to nearby places', () => {
  beforeEach(() => signedInAs(completeUser))
  const kasol = { destCity: { id: 7, name: 'Kasol', state: 'Himachal Pradesh' }, distanceKm: 40 }
  const NEARBY_LINE = 'Jaipur → Kasol · 40 km from Manali'

  it('the card says how far the place is from my destination, and the sheet and list row say the same', async () => {
    serveDeck([deckItem('d1', kasol)])
    const user = userEvent.setup()
    renderApp('/search')
    const card = await topCard()
    expect(within(card).getByText(NEARBY_LINE)).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'About Meera Nair' }))
    expect(within(await screen.findByRole('dialog', { name: 'Meera Nair' })).getByText(NEARBY_LINE)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'List' }))
    expect(within(within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')[0]).getByText(NEARBY_LINE)).toBeInTheDocument()
  })

  it('shows the plain route for a trip to the same city', async () => {
    serveDeck([deckItem('d1')])
    renderApp('/search')
    const card = await topCard()
    expect(within(card).getByText('Jaipur → Manali')).toBeInTheDocument()
    expect(card).not.toHaveTextContent(/km from/)
  })
})

describe('Find travellers: same train', () => {
  beforeEach(() => signedInAs(completeUser))
  const onMyTrain = deckItem('d1', { sameTrain: { number: '12951', name: 'Rajdhani' } })
  const elsewhere = deckItem('d2', {}, { name: 'Kabir Shah' })
  const myTrainTrip = myTrip('t1', { mode: 'TRAIN', train: { number: '12951', name: 'Rajdhani', date: '2027-01-20', coach: 'B4' } })
  const toggle = () => screen.queryByRole('button', { name: 'Same train only' })

  it('shows a "Same train 12951" chip on a card and in a list row, and none on a card without it', async () => {
    serveDeck([onMyTrain, elsewhere])
    const user = userEvent.setup()
    renderApp('/search')
    const card = await topCard()
    expect(card).toHaveTextContent('Same train 12951')
    expect(card).not.toHaveTextContent(/coach/i)
    await user.click(screen.getByRole('button', { name: 'List' }))
    const rows = within(screen.getByRole('list', { name: 'Travellers' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Same train 12951')
    expect(rows[1]).not.toHaveTextContent(/same train/i)
  })

  it('offers no "Same train only" toggle when my trip has no train', async () => {
    serveDeck([onMyTrain])
    renderApp('/search')
    await topCard()
    expect(toggle()).not.toBeInTheDocument()
  })

  it('offers an aria-pressed toggle when my trip has a train; switching it on or off resets the cards and asks again', async () => {
    const seen = { deckUrls: [] as URL[] }
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrainTrip])),
      http.get(`${API}/trips/:id/deck`, ({ request }) => {
        const url = new URL(request.url)
        seen.deckUrls.push(url)
        return HttpResponse.json({ items: url.searchParams.get('sameTrain') === 'true' ? [onMyTrain] : [elsewhere, onMyTrain], hasMore: false })
      }),
    )
    const user = userEvent.setup()
    renderApp('/search')
    expect(await topCard('Kabir Shah')).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    await user.click(toggle()!)
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(await topCard('Meera Nair')).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Kabir Shah' })).not.toBeInTheDocument()
    expect(seen.deckUrls.map((url) => url.searchParams.get('sameTrain'))).toEqual([null, 'true'])
    expect(seen.deckUrls[1].searchParams.has('after')).toBe(false)
    await user.click(toggle()!)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(await topCard('Kabir Shah')).toBeInTheDocument()
    expect(seen.deckUrls[2].searchParams.has('sameTrain')).toBe(false)
  })

  it('says nobody else is on the train when the filtered deck is empty', async () => {
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrainTrip])),
      http.get(`${API}/trips/:id/deck`, ({ request }) => HttpResponse.json({ items: new URL(request.url).searchParams.has('sameTrain') ? [] : [elsewhere], hasMore: false })),
    )
    const user = userEvent.setup()
    renderApp('/search')
    await topCard('Kabir Shah')
    await user.click(toggle()!)
    expect(await screen.findByText('Nobody else on train 12951 yet')).toBeInTheDocument()
  })

  it('sends the filter on later pages too', async () => {
    const urls: URL[] = []
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrainTrip])),
      http.get(`${API}/trips/:id/deck`, ({ request }) => {
        const url = new URL(request.url)
        urls.push(url)
        const filtered = urls.filter((u) => u.searchParams.has('sameTrain')).length
        // Unfiltered: one short page. Filtered: a first page, then a second one with the cursor.
        return HttpResponse.json({ items: [deckItem(`d${urls.length}`, { sameTrain: { number: '12951', name: 'Rajdhani' } })], hasMore: url.searchParams.has('sameTrain') && filtered < 2 })
      }),
    )
    const user = userEvent.setup()
    renderApp('/search')
    await screen.findByRole('article')
    await user.click(toggle()!)
    await vi.waitFor(() => expect(urls.filter((url) => url.searchParams.has('sameTrain'))).toHaveLength(2))
    const filtered = urls.filter((url) => url.searchParams.has('sameTrain'))
    expect(filtered[1].searchParams.get('after')).not.toBeNull()
    expect(filtered[1].searchParams.get('sameTrain')).toBe('true')
  })
})
