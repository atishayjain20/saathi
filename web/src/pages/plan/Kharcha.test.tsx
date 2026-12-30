import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import type { Kharcha } from '../../api'
import { API, completeUser, groupDetail, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

// The viewer is Asha (u1, the signed-in test user). Ravi and Meera are the others.
const asha = { id: 'u1', name: 'Asha Rao', deleted: false, current: true }
const ravi = { id: 'u2', name: 'Ravi', deleted: false, current: true }
const meera = { id: 'u3', name: 'Meera', deleted: false, current: true }
const expense = (id: string, over: Partial<Kharcha['expenses'][number]> = {}) => ({ id, payerId: 'u1', description: 'Dinner', amountPaise: 120000, sharerIds: ['u1', 'u2', 'u3'], createdAt: '2027-01-06T10:00:00.000Z', ...over })
const kharcha = (over: Partial<Kharcha> = {}): Kharcha => ({ ended: false, people: [asha, ravi, meera], expenses: [], settlements: [], balances: [], suggestions: [], ...over })
const answer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })

/** An in-memory Kharcha API (the contract in the design). `writes` records what the browser sent. */
function serveKharcha(data: Kharcha = kharcha(), { base = '/requests/r1' } = {}) {
  const state = { data, gets: 0, writes: [] as { method: string; path: string; body?: Record<string, unknown> }[] }
  const record = async (method: string, path: string, request?: Request) => {
    state.writes.push({ method, path, body: request ? ((await request.json()) as Record<string, unknown>) : undefined })
  }
  server.use(
    http.get(`${API}${base}/kharcha`, () => (state.gets++, HttpResponse.json(state.data))),
    http.post(`${API}${base}/kharcha/expenses`, async ({ request }) => (await record('POST', 'expenses', request), HttpResponse.json({}, { status: 201 }))),
    http.patch(`${API}${base}/kharcha/expenses/:id`, async ({ request, params }) => (await record('PATCH', `expenses/${params.id}`, request), HttpResponse.json({}))),
    http.delete(`${API}${base}/kharcha/expenses/:id`, async ({ params }) => (await record('DELETE', `expenses/${params.id}`), new HttpResponse(null, { status: 204 }))),
    http.post(`${API}${base}/kharcha/settlements`, async ({ request }) => (await record('POST', 'settlements', request), HttpResponse.json({}, { status: 201 }))),
    http.delete(`${API}${base}/kharcha/settlements/:id`, async ({ params }) => (await record('DELETE', `settlements/${params.id}`), new HttpResponse(null, { status: 204 }))),
  )
  return state
}

function serveMatch() {
  server.use(
    http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null, otherInstagram: null })),
    http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
  )
}

async function openKharcha(user = userEvent.setup()) {
  renderApp('/chat/r1')
  await screen.findByText(/no messages yet/i)
  await user.click(screen.getByRole('tab', { name: 'Kharcha' }))
  return user
}
const ready = () => screen.findByRole('heading', { name: 'Settle up' })
const serverSends = async (event: string, payload?: unknown) => {
  const socket = await connectedSocket()
  await act(async () => socket.emit(event, payload))
}

describe('Kharcha', () => {
  beforeEach(() => {
    localStorage.setItem('saathi.safetyTipSeen.r1', 'yes')
    localStorage.setItem('saathi.safetyTipSeen.g1', 'yes')
    signedInAs(completeUser)
    serveMatch()
  })

  describe('amount to paise', () => {
    it.each([
      ['0.29', 29],
      ['19.99', 1999],
      ['1,200.5', 120050],
      ['450', 45000],
      ['100000', 10000000],
      ['100000.01', null],
      ['999999.99', null],
      ['.5', null],
      ['0', null],
      ['1.234', null],
      ['1e3', null],
    ])('turns ₹%s into %s paise (string maths, no floats)', async (typed, paise) => {
      const api = serveKharcha()
      const user = await openKharcha()
      await ready()
      await user.type(screen.getByLabelText('Description'), 'Tea')
      await user.type(screen.getByLabelText('Amount ₹'), typed)
      const add = screen.getByRole('button', { name: 'Add expense' })
      if (paise === null) {
        expect(add).toBeDisabled()
        if (/^\d/.test(typed) && Number(typed) > 100000) expect(screen.getByText(/up to ₹1,00,000/)).toBeInTheDocument()
        return
      }
      await user.click(add)
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0].body).toMatchObject({ amountPaise: paise })
    })
  })

  describe('settle up', () => {
    it('shows Paid only to the two people in a payment', async () => {
      serveKharcha(kharcha({
        expenses: [expense('e1')],
        suggestions: [{ fromUserId: 'u1', toUserId: 'u2', amountPaise: 45000 }, { fromUserId: 'u3', toUserId: 'u2', amountPaise: 30000 }, { fromUserId: 'u2', toUserId: 'u1', amountPaise: 100 }],
        balances: [{ userId: 'u1', netPaise: -45000 }],
      }))
      await openKharcha()
      await ready()
      const rows = screen.getAllByRole('listitem').filter((li) => /pays?/.test(li.textContent ?? '') && /₹/.test(li.textContent ?? ''))
      const rowOf = (text: string) => rows.find((li) => li.textContent?.includes(text))!
      expect(within(rowOf('You pay Ravi ₹450.00')).getByRole('button', { name: /^Paid/ })).toBeInTheDocument()
      expect(within(rowOf('Ravi pays You ₹1.00')).getByRole('button', { name: /^Paid/ })).toBeInTheDocument()
      expect(within(rowOf('Meera pays Ravi ₹300.00')).queryByRole('button')).not.toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /^Paid/ })).toHaveLength(2)
    })

    it('says what the viewer owes, is owed, or that all is settled', async () => {
      serveKharcha(kharcha({ expenses: [expense('e1')], balances: [{ userId: 'u1', netPaise: -45000 }] }))
      await openKharcha()
      expect(await screen.findByText('You owe ₹450.00')).toBeInTheDocument()
    })

    it.each([
      [75000, 'You get back ₹750.00'],
      [0, "You're settled up"],
    ])('shows %s as "%s"', async (netPaise, text) => {
      serveKharcha(kharcha({ expenses: [expense('e1')], balances: [{ userId: 'u1', netPaise }] }))
      await openKharcha()
      expect(await screen.findByText(text)).toBeInTheDocument()
    })

    it('says No expenses yet when the ledger is empty', async () => {
      serveKharcha()
      await openKharcha()
      await ready()
      expect(screen.getByText('No expenses yet.')).toBeInTheDocument()
    })

    it('says All settled up when expenses exist but nobody owes', async () => {
      serveKharcha(kharcha({ expenses: [expense('e1')] }))
      await openKharcha()
      expect(await screen.findByText('All settled up.')).toBeInTheDocument()
    })

    it('posts the exact suggestion on Paid, then reloads', async () => {
      const api = serveKharcha(kharcha({ expenses: [expense('e1')], suggestions: [{ fromUserId: 'u1', toUserId: 'u2', amountPaise: 45000 }] }))
      const user = await openKharcha()
      await user.click(await screen.findByRole('button', { name: /^Paid/ }))
      await vi.waitFor(() => expect(api.gets).toBe(2))
      expect(api.writes).toEqual([{ method: 'POST', path: 'settlements', body: { fromUserId: 'u1', toUserId: 'u2', amountPaise: 45000 } }])
    })

    it('shows a 409 message on Paid and reloads', async () => {
      const api = serveKharcha(kharcha({ expenses: [expense('e1')], suggestions: [{ fromUserId: 'u1', toUserId: 'u2', amountPaise: 45000 }] }))
      server.use(http.post(`${API}/requests/r1/kharcha/settlements`, () => answer(409, 'Balances changed. Refresh and try again.')))
      const user = await openKharcha()
      await user.click(await screen.findByRole('button', { name: /^Paid/ }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Balances changed. Refresh and try again.')
      expect(api.gets).toBe(2)
    })
  })

  describe('payments', () => {
    it('lists payments and offers Undo only on the ones the viewer marked', async () => {
      const api = serveKharcha(kharcha({
        expenses: [expense('e1')],
        settlements: [
          { id: 's1', fromUserId: 'u2', toUserId: 'u1', amountPaise: 45000, createdById: 'u1', createdAt: '2027-01-07T10:00:00.000Z' },
          { id: 's2', fromUserId: 'u3', toUserId: 'u1', amountPaise: 30000, createdAt: '2027-01-07T11:00:00.000Z', createdById: 'u3' },
        ],
      }))
      const user = await openKharcha()
      expect(await screen.findByText('Ravi paid You ₹450.00')).toBeInTheDocument()
      expect(screen.getByText('Meera paid You ₹300.00')).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /^Undo/ })).toHaveLength(1)
      await user.click(screen.getByRole('button', { name: /^Undo/ }))
      await vi.waitFor(() => expect(api.writes).toEqual([{ method: 'DELETE', path: 'settlements/s1', body: undefined }]))
    })
  })

  describe('expenses', () => {
    it('ticks everyone by default and sends the trimmed description, paise and sharers', async () => {
      const api = serveKharcha()
      const user = await openKharcha()
      await ready()
      await user.type(screen.getByLabelText('Description'), '  Taxi  ')
      await user.type(screen.getByLabelText('Amount ₹'), '1,200')
      expect(screen.getAllByRole('checkbox')).toHaveLength(3)
      for (const box of screen.getAllByRole('checkbox')) expect(box).toBeChecked()
      await user.click(screen.getByRole('checkbox', { name: 'Meera' }))
      await user.click(screen.getByRole('button', { name: 'Add expense' }))
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0]).toEqual({ method: 'POST', path: 'expenses', body: { description: 'Taxi', amountPaise: 120000, sharerIds: ['u1', 'u2'] } })
      await vi.waitFor(() => expect(api.gets).toBe(2))
    })

    it('disables Add when nobody is ticked', async () => {
      serveKharcha()
      const user = await openKharcha()
      await ready()
      await user.type(screen.getByLabelText('Description'), 'Tea')
      await user.type(screen.getByLabelText('Amount ₹'), '10')
      expect(screen.getByRole('button', { name: 'Add expense' })).toBeEnabled()
      for (const box of screen.getAllByRole('checkbox')) await user.click(box)
      expect(screen.getByRole('button', { name: 'Add expense' })).toBeDisabled()
    })

    it('reads "Paid by Asha · ₹1,200.00 · split 3 ways" and calls a blank description Expense', async () => {
      serveKharcha(kharcha({ expenses: [expense('e1', { payerId: 'u2' }), expense('e2', { payerId: 'u2', description: '', amountPaise: 5000, sharerIds: ['u1', 'u2'] })] }))
      await openKharcha()
      expect(await screen.findByText('Paid by Ravi · ₹1,200.00 · split 3 ways')).toBeInTheDocument()
      expect(screen.getByText('Paid by Ravi · ₹50.00 · split 2 ways')).toBeInTheDocument()
      expect(screen.getByText('Expense')).toBeInTheDocument()
    })

    it('opens only the viewer\'s own expenses for editing', async () => {
      serveKharcha(kharcha({ expenses: [expense('e1', { description: 'Mine' }), expense('e2', { payerId: 'u2', description: 'Theirs' })] }))
      await openKharcha()
      expect(await screen.findByRole('button', { name: 'Mine, edit' })).toBeInTheDocument()
      expect(screen.getByText('Theirs')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Theirs, edit' })).not.toBeInTheDocument()
    })

    it('saves an edit with PATCH and deletes with DELETE', async () => {
      const api = serveKharcha(kharcha({ expenses: [expense('e1', { description: 'Mine' })] }))
      const user = await openKharcha()
      await user.click(await screen.findByRole('button', { name: 'Mine, edit' }))
      const form = screen.getByRole('form', { name: 'Edit expense' })
      const description = within(form).getByLabelText('Description')
      await user.clear(description)
      await user.type(description, 'Lunch')
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0]).toEqual({ method: 'PATCH', path: 'expenses/e1', body: { description: 'Lunch', amountPaise: 120000, sharerIds: ['u1', 'u2', 'u3'] } })
      await user.click(await screen.findByRole('button', { name: 'Mine, edit' }))
      await user.click(within(screen.getByRole('form', { name: 'Edit expense' })).getByRole('button', { name: 'Delete' }))
      await vi.waitFor(() => expect(api.writes).toHaveLength(2))
      expect(api.writes[1]).toMatchObject({ method: 'DELETE', path: 'expenses/e1' })
    })

    it('does not add someone who joins while the edit form is open', async () => {
      const api = serveKharcha(kharcha({ people: [asha, ravi], expenses: [expense('e1', { description: 'Mine', sharerIds: ['u1', 'u2'] })] }))
      const user = await openKharcha()
      await user.click(await screen.findByRole('button', { name: 'Mine, edit' }))
      api.data = kharcha({ people: [asha, ravi, meera], expenses: [expense('e1', { description: 'Mine', sharerIds: ['u1', 'u2'] })] })
      await serverSends('kharcha-updated', { requestId: 'r1', tripId: null })
      const form = screen.getByRole('form', { name: 'Edit expense' })
      expect(await within(form).findByRole('checkbox', { name: 'Meera' }, { timeout: 2500 })).not.toBeChecked()
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0].body).toMatchObject({ sharerIds: ['u1', 'u2'] })
    })

    it('shows "Deleted user" for a deleted account', async () => {
      serveKharcha(kharcha({ people: [asha, { id: 'u2', name: null, deleted: true, current: false }], expenses: [expense('e1', { payerId: 'u2', sharerIds: ['u1', 'u2'] })] }))
      await openKharcha()
      expect(await screen.findByText(/^Paid by Deleted user/)).toBeInTheDocument()
    })

    it('splits only among current participants in the form (a person who left is not offered)', async () => {
      serveKharcha(kharcha({ people: [asha, ravi, { ...meera, current: false }] }))
      await openKharcha()
      await ready()
      expect(screen.getAllByRole('checkbox')).toHaveLength(2)
      expect(screen.queryByRole('checkbox', { name: 'Meera' })).not.toBeInTheDocument()
    })
  })

  describe('ended', () => {
    it('shows the banner, hides the add form and still allows Paid', async () => {
      serveKharcha(kharcha({ ended: true, expenses: [expense('e1')], suggestions: [{ fromUserId: 'u1', toUserId: 'u2', amountPaise: 45000 }] }))
      await openKharcha()
      expect(await screen.findByText("The match ended. Expenses can't change; you can still mark payments paid.")).toBeInTheDocument()
      expect(screen.queryByLabelText('Description')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Mine, edit' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Paid/ })).toBeEnabled()
    })
  })

  describe('loading', () => {
    it.each([403, 404])('says Kharcha is no longer available on a %i', async (status) => {
      server.use(http.get(`${API}/requests/r1/kharcha`, () => answer(status, 'Request not found')))
      await openKharcha()
      expect(await screen.findByRole('alert')).toHaveTextContent('Kharcha is no longer available.')
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    })

    it('offers Try again when the first load fails', async () => {
      server.use(http.get(`${API}/requests/r1/kharcha`, () => answer(500, 'Something broke')))
      const user = await openKharcha()
      expect(await screen.findByRole('alert')).toHaveTextContent('Something broke')
      serveKharcha()
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await ready()).toBeInTheDocument()
    })
  })

  describe('realtime', () => {
    it.each([
      ['kharcha-updated', { requestId: 'r1', tripId: null }],
      ['request-updated', { requestId: 'r1', status: 'CANCELLED' }],
    ])('reloads on %s for this chat', async (event, payload) => {
      const api = serveKharcha()
      await openKharcha()
      await ready()
      await serverSends(event, payload)
      await vi.waitFor(() => expect(api.gets).toBe(2), { timeout: 2500 })
    })

    it('ignores kharcha-updated for another chat', async () => {
      const api = serveKharcha()
      await openKharcha()
      await ready()
      await serverSends('kharcha-updated', { requestId: 'other', tripId: null })
      await new Promise((resolve) => setTimeout(resolve, 1300))
      expect(api.gets).toBe(1)
    })
  })

  describe('chats', () => {
    it('adds a Kharcha tab to a group chat and loads the group Kharcha', async () => {
      server.use(
        http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
        http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
      )
      const api = serveKharcha(kharcha({ expenses: [expense('e1')] }), { base: '/groups/g1' })
      const user = userEvent.setup()
      renderApp('/groups/g1')
      await screen.findByText(/no messages yet/i)
      expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Chat', 'Plan', 'Kharcha', 'Album'])
      await user.click(screen.getByRole('tab', { name: 'Kharcha' }))
      expect(await screen.findByText('Paid by You · ₹1,200.00 · split 3 ways')).toBeInTheDocument()
      expect(api.gets).toBe(1)
    })

    it('adds a Kharcha tab to a match chat', async () => {
      serveKharcha()
      await openKharcha()
      await ready()
      expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Chat', 'Plan', 'Kharcha', 'Album'])
      expect(screen.getByRole('tab', { name: 'Kharcha' })).toHaveAttribute('aria-selected', 'true')
    })
  })
})
