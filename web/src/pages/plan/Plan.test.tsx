import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import type { PlanItem } from '../../api'
import { API, completeUser, groupDetail, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

let counter = 0
const stamp = () => `2027-01-05T10:${String(Math.floor(counter / 60)).padStart(2, '0')}:${String(counter++ % 60).padStart(2, '0')}.000Z`
const todo = (text: string, over: Partial<PlanItem> = {}): PlanItem => ({ id: `c-${text}`, kind: 'CHECKLIST', text, done: false, assigneeId: null, day: null, time: null, note: null, createdAt: stamp(), updatedAt: stamp(), ...over })
const entry = (text: string, day: number, over: Partial<PlanItem> = {}): PlanItem => ({ id: `i-${text}`, kind: 'ITINERARY', text, done: false, assigneeId: null, day, time: null, note: null, createdAt: stamp(), updatedAt: stamp(), ...over })
const answer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })

/** An in-memory plan API (section 6 of the design, with `readOnly` added to the GET). `writes` records what the browser sent. */
function servePlan(initial: PlanItem[] = [], { base = '/requests/r1', readOnly = false } = {}) {
  const state = { items: [...initial], readOnly, gets: 0, writes: [] as { method: string; id?: string; body?: Record<string, unknown> }[] }
  let next = 1
  server.use(
    http.get(`${API}${base}/plan`, () => (state.gets++, HttpResponse.json({ items: state.items, readOnly: state.readOnly }))),
    http.post(`${API}${base}/plan`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      state.writes.push({ method: 'POST', body })
      const created = { ...todo('', { id: `new-${next++}` }), ...body, createdAt: stamp(), updatedAt: stamp() } as PlanItem
      state.items.push(created)
      return HttpResponse.json(created, { status: 201 })
    }),
    http.patch(`${API}${base}/plan/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>
      state.writes.push({ method: 'PATCH', id: params.id as string, body })
      const index = state.items.findIndex((i) => i.id === params.id)
      if (index < 0) return answer(404, 'This item was deleted')
      state.items[index] = { ...state.items[index], ...body } as PlanItem
      return HttpResponse.json(state.items[index])
    }),
    http.delete(`${API}${base}/plan/:id`, ({ params }) => {
      state.writes.push({ method: 'DELETE', id: params.id as string })
      state.items = state.items.filter((i) => i.id !== params.id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return state
}

const matchDetail = (over: Record<string, unknown> = {}) => ({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null, otherInstagram: null, ...over })
function serveMatch(over: Record<string, unknown> = {}) {
  server.use(
    http.get(`${API}/requests/r1`, () => HttpResponse.json(matchDetail(over))),
    http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
  )
}
function serveGroup(over: Record<string, unknown> = {}) {
  server.use(
    http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1', over))),
    http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
  )
}

/** Opens the match chat and its Plan tab. */
async function openPlan(user = userEvent.setup()) {
  renderApp('/chat/r1')
  await screen.findByText(/no messages yet/i)
  await user.click(screen.getByRole('tab', { name: 'Plan' }))
  return user
}
async function openGroupPlan(user = userEvent.setup(), { messages = true } = {}) {
  renderApp('/groups/g1')
  if (messages) await screen.findByText(/no messages yet/i)
  else await screen.findByRole('heading', { name: 'Manali group' })
  await user.click(screen.getByRole('tab', { name: 'Plan' }))
  return user
}
const checklistReady = () => screen.findByRole('heading', { name: 'Checklist' })
const addForm = (name: string) => screen.getByRole('form', { name })
const serverSends = async (event: string, payload?: unknown) => {
  const socket = await connectedSocket()
  await act(async () => socket.emit(event, payload))
}
const mine = { requestId: 'r1', tripId: null }

describe('Plan', () => {
  beforeEach(() => {
    localStorage.setItem('saathi.safetyTipSeen.r1', 'yes')
    localStorage.setItem('saathi.safetyTipSeen.g1', 'yes')
    signedInAs(completeUser)
    serveMatch()
  })

  describe('loading', () => {
    it('shows the empty checklist and itinerary with the add controls', async () => {
      servePlan()
      await openPlan()
      await checklistReady()
      expect(screen.getByText('Nothing on the list yet.')).toBeInTheDocument()
      expect(screen.getByText('No days planned yet.')).toBeInTheDocument()
      expect(screen.getByRole('textbox', { name: 'Add an item' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Add day' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Itinerary' })).toBeInTheDocument()
    })

    it('offers Try again when the first load fails, and loads on the retry', async () => {
      server.use(http.get(`${API}/requests/r1/plan`, () => answer(500, 'Something broke')))
      const user = await openPlan()
      expect(await screen.findByRole('alert')).toHaveTextContent('Something broke')
      servePlan([todo('Book bus')])
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByRole('checkbox', { name: 'Book bus' })).toBeInTheDocument()
    })

    it.each([403, 404])('says the plan is not available on a %i (blocked pair, left or removed)', async (status) => {
      server.use(http.get(`${API}/requests/r1/plan`, () => answer(status, 'Request not found')))
      await openPlan()
      expect(await screen.findByRole('alert')).toHaveTextContent('This plan is no longer available.')
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Checklist' })).not.toBeInTheDocument()
    })
  })

  describe('checklist', () => {
    it('adds an item with Enter, empties the box and keeps the focus there', async () => {
      const api = servePlan()
      const user = await openPlan()
      await checklistReady()
      const box = screen.getByRole('textbox', { name: 'Add an item' })
      await user.type(box, '  Book the bus{Enter}')
      expect(await screen.findByRole('checkbox', { name: 'Book the bus' })).not.toBeChecked()
      expect(api.writes).toEqual([{ method: 'POST', body: { kind: 'CHECKLIST', text: 'Book the bus' } }])
      expect(box).toHaveValue('')
      expect(box).toHaveFocus()
      expect(screen.queryByText('Nothing on the list yet.')).not.toBeInTheDocument()
    })

    it('adds an item for someone from the people in this chat', async () => {
      const api = servePlan()
      const user = await openPlan()
      await checklistReady()
      const form = addForm('Add checklist item')
      const assignee = within(form).getByRole('combobox', { name: 'Assigned to' })
      expect(within(assignee).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nobody', 'Asha Rao', 'Meera Nair'])
      await user.type(within(form).getByRole('textbox'), 'Pack snacks')
      await user.selectOptions(assignee, 'Meera Nair')
      await user.click(within(form).getByRole('button', { name: 'Add' }))
      await screen.findByRole('checkbox', { name: 'Pack snacks' })
      expect(api.writes[0].body).toEqual({ kind: 'CHECKLIST', text: 'Pack snacks', assigneeId: 'o1' })
      expect(assignee).toHaveDisplayValue('Nobody') // the next item starts unassigned
    })

    it('shows only the assignee name on a row, and nothing for an item nobody has', async () => {
      servePlan([todo('Book bus', { assigneeId: 'o1' }), todo('Pack snacks')])
      await openPlan()
      const rows = within(await screen.findByRole('list', { name: 'Checklist' })).getAllByRole('listitem')
      expect(rows[0]).toHaveTextContent('Meera Nair')
      expect(rows[1]).not.toHaveTextContent('Nair')
    })

    it('does not add an empty item and shows a counter of 200 characters', async () => {
      const api = servePlan()
      const user = await openPlan()
      await checklistReady()
      const form = addForm('Add checklist item')
      expect(within(form).getByRole('button', { name: 'Add' })).toBeDisabled()
      const box = within(form).getByRole('textbox')
      expect(box).toHaveAttribute('maxlength', '200')
      await user.type(box, 'abc')
      expect(within(form).getByText('3/200')).toBeInTheDocument()
      expect(api.writes).toEqual([])
    })

    it('shows the tick at once, sends only done, and keeps it', async () => {
      const api = servePlan([todo('Book bus')])
      server.use(http.patch(`${API}/requests/r1/plan/:id`, async ({ request }) => (api.writes.push({ method: 'PATCH', body: (await request.json()) as never }), await delay(150), HttpResponse.json(todo('Book bus', { done: true })))))
      const user = await openPlan()
      const box = await screen.findByRole('checkbox', { name: 'Book bus' })
      await user.click(box)
      expect(box).toBeChecked() // before the server answered
      await act(async () => await delay(250))
      expect(api.writes).toEqual([{ method: 'PATCH', body: { done: true } }])
      expect(box).toBeChecked()
    })

    it('puts the tick back and shows the message when the server refuses', async () => {
      servePlan([todo('Book bus')])
      server.use(http.patch(`${API}/requests/r1/plan/:id`, () => answer(500, 'Something broke')))
      const user = await openPlan()
      const box = await screen.findByRole('checkbox', { name: 'Book bus' })
      await user.click(box)
      expect(await screen.findByRole('alert')).toHaveTextContent('Something broke')
      expect(box).not.toBeChecked()
    })

    it('edits the text and the assignee, sending only what changed, and hands focus back to the row', async () => {
      const api = servePlan([todo('Book bus')])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Book bus, edit' }))
      const form = screen.getByRole('form', { name: 'Edit item' })
      const text = within(form).getByRole('textbox', { name: 'Item' })
      expect(text).toHaveFocus()
      expect(text).toHaveValue('Book bus')
      await user.clear(text)
      await user.type(text, 'Book the night bus')
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      const edit = await screen.findByRole('button', { name: 'Book the night bus, edit' })
      expect(api.writes).toEqual([{ method: 'PATCH', id: 'c-Book bus', body: { text: 'Book the night bus' } }])
      expect(screen.queryByRole('form', { name: 'Edit item' })).not.toBeInTheDocument()
      expect(edit).toHaveFocus()
    })

    it('closes the editor with Cancel and sends nothing; Save with no change sends nothing either', async () => {
      const api = servePlan([todo('Book bus')])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Book bus, edit' }))
      await user.click(within(screen.getByRole('form', { name: 'Edit item' })).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('form', { name: 'Edit item' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Book bus, edit' }))
      await user.click(within(screen.getByRole('form', { name: 'Edit item' })).getByRole('button', { name: 'Save' }))
      expect(screen.queryByRole('form', { name: 'Edit item' })).not.toBeInTheDocument()
      expect(api.writes).toEqual([])
    })

    it('deletes from the editor and moves focus to the Checklist heading', async () => {
      const api = servePlan([todo('Book bus'), todo('Pack snacks')])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Book bus, edit' }))
      await user.click(within(screen.getByRole('form', { name: 'Edit item' })).getByRole('button', { name: 'Delete' }))
      await vi.waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Book bus' })).not.toBeInTheDocument())
      expect(api.writes).toEqual([{ method: 'DELETE', id: 'c-Book bus' }])
      expect(screen.getByRole('checkbox', { name: 'Pack snacks' })).toBeInTheDocument()
      await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Checklist' })).toHaveFocus())
    })

    it('shows a 409 from the server under the form and keeps what was typed', async () => {
      servePlan()
      server.use(http.post(`${API}/requests/r1/plan`, () => answer(409, 'This plan is full (200 items)')))
      const user = await openPlan()
      await checklistReady()
      await user.type(screen.getByRole('textbox', { name: 'Add an item' }), 'One more{Enter}')
      expect(await screen.findByRole('alert')).toHaveTextContent('This plan is full (200 items)')
      expect(screen.getByRole('textbox', { name: 'Add an item' })).toHaveValue('One more')
    })

    it('shows a 400 validation list from the server', async () => {
      servePlan()
      server.use(http.post(`${API}/requests/r1/plan`, () => HttpResponse.json({ statusCode: 400, message: ['text must be shorter than or equal to 200 characters', 'Choose someone in this chat'] }, { status: 400 })))
      const user = await openPlan()
      await checklistReady()
      await user.type(screen.getByRole('textbox', { name: 'Add an item' }), 'x{Enter}')
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('text must be shorter than or equal to 200 characters')
      expect(alert).toHaveTextContent('Choose someone in this chat')
    })

    it('keeps the editor and the draft open when the network is down', async () => {
      servePlan([todo('Book bus')])
      server.use(http.patch(`${API}/requests/r1/plan/:id`, () => HttpResponse.error()))
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Book bus, edit' }))
      const form = screen.getByRole('form', { name: 'Edit item' })
      await user.type(within(form).getByRole('textbox', { name: 'Item' }), ' and tea')
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      expect(await within(form).findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
      expect(within(form).getByRole('textbox', { name: 'Item' })).toHaveValue('Book bus and tea')
    })

    it('removes an item that someone else deleted and says so', async () => {
      servePlan([todo('Book bus'), todo('Pack snacks')])
      server.use(http.patch(`${API}/requests/r1/plan/:id`, () => answer(404, 'This item was deleted')))
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Book bus, edit' }))
      const form = screen.getByRole('form', { name: 'Edit item' })
      await user.type(within(form).getByRole('textbox', { name: 'Item' }), '!')
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('This item was deleted')
      expect(screen.queryByRole('checkbox', { name: 'Book bus' })).not.toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'Pack snacks' })).toBeInTheDocument()
      expect(screen.queryByRole('form', { name: 'Edit item' })).not.toBeInTheDocument()
    })

    it('says the plan is no longer available when a write is refused because I lost access', async () => {
      servePlan([todo('Book bus')])
      const user = await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      server.use(
        http.patch(`${API}/requests/r1/plan/:id`, () => answer(404, 'Request not found')),
        http.get(`${API}/requests/r1/plan`, () => answer(404, 'Request not found')),
      )
      await user.click(screen.getByRole('checkbox', { name: 'Book bus' }))
      expect(await screen.findByText('This plan is no longer available.')).toBeInTheDocument()
    })

    it('shows the limit and stops adding at 200 items', async () => {
      servePlan(Array.from({ length: 200 }, (_, i) => todo(`Item ${i}`)))
      await openPlan()
      await checklistReady()
      expect(await screen.findByText('This plan is full (200 items).')).toBeInTheDocument()
      expect(within(addForm('Add checklist item')).getByRole('button', { name: 'Add' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Add day' })).toBeDisabled()
    })
  })

  describe('itinerary', () => {
    const planned = () => [entry('Museum', 1, { time: '14:00', note: 'Old fort' }), entry('Breakfast', 1, { time: '08:30' }), entry('Check in', 1), entry('Trek', 3)]

    it('groups entries by day, dated for a fixed trip, sorted by time with untimed first', async () => {
      servePlan(planned())
      await openPlan()
      const day1 = await screen.findByRole('region', { name: 'Day 1 · 20 Jan 2027' })
      expect(within(day1).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        expect.stringContaining('Check in'),
        expect.stringMatching(/08:30.*Breakfast/),
        expect.stringMatching(/14:00.*Museum.*Old fort/),
      ])
      expect(screen.getByRole('region', { name: 'Day 3 · 22 Jan 2027' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /Day 2/ })).not.toBeInTheDocument()
    })

    it('shows only "Day N" for a trip with flexible dates', async () => {
      serveMatch({ trip: { ...requestItem('r1').trip, dateFlex: 'ANYTIME' } })
      servePlan(planned())
      await openPlan()
      expect(await screen.findByRole('region', { name: 'Day 1' })).toBeInTheDocument()
    })

    it('adds a day with text, time and a note, and puts the new day after the last one', async () => {
      const api = servePlan([entry('Trek', 3)])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Add day' }))
      const form = screen.getByRole('form', { name: 'Add entry' })
      expect(within(form).getByRole('textbox', { name: 'Entry' })).toHaveFocus()
      expect(within(form).getByRole('combobox', { name: 'Day' })).toHaveValue('4')
      await user.type(within(form).getByRole('textbox', { name: 'Entry' }), 'Dinner')
      await user.type(within(form).getByLabelText('Time (optional)'), '20:15')
      await user.type(within(form).getByRole('textbox', { name: 'Place or note (optional)' }), 'Cafe near the lake')
      await user.click(within(form).getByRole('button', { name: 'Add' }))
      const day4 = await screen.findByRole('region', { name: 'Day 4 · 23 Jan 2027' })
      expect(day4).toHaveTextContent(/20:15.*Dinner.*Cafe near the lake/)
      expect(api.writes).toEqual([{ method: 'POST', body: { kind: 'ITINERARY', text: 'Dinner', day: 4, time: '20:15', note: 'Cafe near the lake' } }])
      expect(screen.queryByRole('form', { name: 'Add entry' })).not.toBeInTheDocument()
    })

    it('adds an entry under a day with only the text', async () => {
      const api = servePlan([entry('Trek', 3)])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Add entry to Day 3' }))
      const form = screen.getByRole('form', { name: 'Add entry' })
      expect(within(form).getByRole('combobox', { name: 'Day' })).toHaveValue('3')
      await user.type(within(form).getByRole('textbox', { name: 'Entry' }), 'Lunch{Enter}')
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0].body).toEqual({ kind: 'ITINERARY', text: 'Lunch', day: 3 })
    })

    it('moves an entry to another day through its editor, sending only the day', async () => {
      const api = servePlan(planned())
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: /Trek, edit/ }))
      const form = screen.getByRole('form', { name: 'Edit entry' })
      const day = within(form).getByRole('combobox', { name: 'Day' })
      expect(within(day).getAllByRole('option')).toHaveLength(30)
      await user.selectOptions(day, 'Day 2')
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      expect(await screen.findByRole('region', { name: 'Day 2 · 21 Jan 2027' })).toHaveTextContent('Trek')
      expect(screen.queryByRole('region', { name: /Day 3/ })).not.toBeInTheDocument()
      expect(api.writes).toEqual([{ method: 'PATCH', id: 'i-Trek', body: { day: 2 } }])
    })

    it('clears the time and the note by sending null', async () => {
      const api = servePlan([entry('Museum', 1, { time: '14:00', note: 'Old fort' })])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: /Museum.*edit/ }))
      const form = screen.getByRole('form', { name: 'Edit entry' })
      await user.clear(within(form).getByLabelText('Time (optional)'))
      await user.clear(within(form).getByRole('textbox', { name: 'Place or note (optional)' }))
      await user.click(within(form).getByRole('button', { name: 'Save' }))
      await vi.waitFor(() => expect(api.writes).toHaveLength(1))
      expect(api.writes[0].body).toEqual({ time: null, note: null })
    })

    it('deletes an entry from its editor and moves focus to the Itinerary heading', async () => {
      const api = servePlan([entry('Trek', 3)])
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: /Trek, edit/ }))
      await user.click(within(screen.getByRole('form', { name: 'Edit entry' })).getByRole('button', { name: 'Delete' }))
      await vi.waitFor(() => expect(screen.getByText('No days planned yet.')).toBeInTheDocument())
      expect(api.writes).toEqual([{ method: 'DELETE', id: 'i-Trek' }])
      await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Itinerary' })).toHaveFocus())
    })

    it('shows the 20-entry limit of a day: no Add entry, and that day cannot be picked in a form', async () => {
      servePlan([...Array.from({ length: 20 }, (_, i) => entry(`Stop ${i}`, 2)), entry('Trek', 3)])
      const user = await openPlan()
      const day2 = await screen.findByRole('region', { name: 'Day 2 · 21 Jan 2027' })
      expect(within(day2).getByText('Day 2 is full (20 entries).')).toBeInTheDocument()
      expect(within(day2).getByRole('button', { name: 'Add entry to Day 2' })).toBeDisabled()
      await user.click(screen.getByRole('button', { name: /Trek, edit/ }))
      expect(within(screen.getByRole('form', { name: 'Edit entry' })).getByRole('option', { name: 'Day 2 (full)' })).toBeDisabled()
    })

    it('shows the server message when a day turns out to be full', async () => {
      servePlan([entry('Trek', 3)])
      server.use(http.post(`${API}/requests/r1/plan`, () => answer(409, 'Day 3 is full (20 entries)')))
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Add entry to Day 3' }))
      await user.type(screen.getByRole('textbox', { name: 'Entry' }), 'Lunch{Enter}')
      expect(await screen.findByRole('alert')).toHaveTextContent('Day 3 is full (20 entries)')
      expect(screen.getByRole('form', { name: 'Add entry' })).toBeInTheDocument()
    })

    it('limits the entry and the note to 200 characters with counters', async () => {
      servePlan()
      const user = await openPlan()
      await user.click(await screen.findByRole('button', { name: 'Add day' }))
      const form = screen.getByRole('form', { name: 'Add entry' })
      expect(within(form).getByRole('textbox', { name: 'Entry' })).toHaveAttribute('maxlength', '200')
      expect(within(form).getByRole('textbox', { name: 'Place or note (optional)' })).toHaveAttribute('maxlength', '200')
      await user.type(within(form).getByRole('textbox', { name: 'Entry' }), 'abcd')
      expect(within(form).getByText('4/200')).toBeInTheDocument()
      expect(within(form).getByText('0/200')).toBeInTheDocument()
    })

    it('hides Add day once day 30 is used', async () => {
      servePlan([entry('Last day', 30)])
      await openPlan()
      await screen.findByRole('region', { name: /Day 30/ })
      expect(screen.queryByRole('button', { name: 'Add day' })).not.toBeInTheDocument()
    })
  })

  describe('read-only plan (the match or group ended)', () => {
    it('says why, and shows no control that changes the plan', async () => {
      servePlan([todo('Book bus', { done: true, assigneeId: 'o1' }), entry('Trek', 3, { time: '09:00' })], { readOnly: true })
      await openPlan()
      expect(await screen.findByText('This plan is read-only because the match ended.')).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'Book bus' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Book bus' })).toBeDisabled()
      expect(within(screen.getByRole('list', { name: 'Checklist' })).getByText('Meera Nair')).toBeInTheDocument()
      expect(screen.getByText('Trek')).toBeInTheDocument()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /edit|add/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
    })

    it('shows the empty state without add controls', async () => {
      servePlan([], { readOnly: true })
      await openPlan()
      expect(await screen.findByText('Nothing on the list yet.')).toBeInTheDocument()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add day' })).not.toBeInTheDocument()
    })

    it('is reachable on a cancelled match, whose chat tab says it is closed', async () => {
      serveMatch({ status: 'CANCELLED' })
      servePlan([todo('Book bus')], { readOnly: true })
      const user = userEvent.setup()
      renderApp('/chat/r1')
      expect(await screen.findByText('This chat is closed.')).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Plan' }))
      expect(await screen.findByText('This plan is read-only because the match ended.')).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'Book bus' })).toBeDisabled()
      expect(screen.queryByText('This chat is closed.')).not.toBeInTheDocument()
    })

    it('turns read-only when the match is cancelled while the plan is open', async () => {
      const api = servePlan([todo('Book bus')])
      await openPlan()
      await screen.findByRole('textbox', { name: 'Add an item' })
      api.readOnly = true
      await serverSends('request-updated', { requestId: 'r1', status: 'CANCELLED' })
      expect(await screen.findByText('This plan is read-only because the match ended.', undefined, { timeout: 2500 })).toBeInTheDocument()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('says the group ended on a group plan', async () => {
      serveGroup({ ended: true })
      servePlan([todo('Book bus')], { base: '/groups/g1', readOnly: true })
      await openGroupPlan(undefined, { messages: false })
      expect(await screen.findByText('This plan is read-only because the group ended.')).toBeInTheDocument()
    })
  })

  describe('live updates', () => {
    it('reloads once, a second after the last plan-updated for this chat, however many arrive', async () => {
      const api = servePlan([todo('Book bus')])
      await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      expect(api.gets).toBe(1)
      api.items.push(todo('Pack snacks'))
      for (let i = 0; i < 3; i++) await serverSends('plan-updated', mine)
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(api.gets).toBe(1) // still waiting
      expect(await screen.findByRole('checkbox', { name: 'Pack snacks' }, { timeout: 2500 })).toBeInTheDocument()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(api.gets).toBe(2)
    })

    it('ignores a plan-updated for another chat or a group', async () => {
      const api = servePlan([todo('Book bus')])
      await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      await serverSends('plan-updated', { requestId: 'other', tripId: null })
      await serverSends('plan-updated', { requestId: null, tripId: 'r1' })
      await new Promise((resolve) => setTimeout(resolve, 1300))
      expect(api.gets).toBe(1)
    })

    it('drops an answer that arrives after a newer one', async () => {
      servePlan([todo('Book bus')])
      await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      let calls = 0
      server.use(
        http.get(`${API}/requests/r1/plan`, async () => {
          calls++
          if (calls === 1) return (await delay(500), HttpResponse.json({ items: [todo('Stale item')], readOnly: false }))
          return HttpResponse.json({ items: [todo('Fresh item')], readOnly: false })
        }),
      )
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects()) // the first connect is not a reconnect
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects()) // reload 1 (slow)
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects()) // reload 2 (fast)
      expect(await screen.findByRole('checkbox', { name: 'Fresh item' })).toBeInTheDocument()
      await act(async () => await delay(700))
      expect(screen.queryByRole('checkbox', { name: 'Stale item' })).not.toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'Fresh item' })).toBeInTheDocument()
    })

    it('does not reload after the tab is left', async () => {
      const api = servePlan([todo('Book bus')])
      const user = await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      await serverSends('plan-updated', mine)
      await user.click(screen.getByRole('tab', { name: 'Chat' }))
      await new Promise((resolve) => setTimeout(resolve, 1300))
      expect(api.gets).toBe(1)
    })
  })

  describe('group plan', () => {
    beforeEach(() => serveGroup())

    it('uses the group routes, names the members in the assignee list, and shows the assignee name only', async () => {
      const api = servePlan([todo('Book bus', { assigneeId: 'm3' })], { base: '/groups/g1' })
      const user = await openGroupPlan()
      expect(await screen.findByRole('checkbox', { name: 'Book bus' })).toBeInTheDocument()
      expect(within(screen.getByRole('list', { name: 'Checklist' })).getByText('Kabir Shah')).toBeInTheDocument()
      const form = addForm('Add checklist item')
      expect(within(within(form).getByRole('combobox', { name: 'Assigned to' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nobody', 'Meera Nair', 'Asha Rao', 'Kabir Shah'])
      await user.type(within(form).getByRole('textbox'), 'Pack snacks{Enter}')
      await screen.findByRole('checkbox', { name: 'Pack snacks' })
      expect(api.writes).toEqual([{ method: 'POST', body: { kind: 'CHECKLIST', text: 'Pack snacks' } }])
    })

    it('reloads on plan-updated for this group and on group-updated (a member left or was removed)', async () => {
      const api = servePlan([todo('Book bus')], { base: '/groups/g1' })
      await openGroupPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      await serverSends('plan-updated', { requestId: null, tripId: 'g1' })
      await vi.waitFor(() => expect(api.gets).toBe(2), { timeout: 2500 })
      await serverSends('group-updated', { tripId: 'g1' })
      await vi.waitFor(() => expect(api.gets).toBe(3), { timeout: 2500 })
    })

    it('shows the plan of a group member with the dated days', async () => {
      servePlan([entry('Trek', 2)], { base: '/groups/g1' })
      await openGroupPlan()
      expect(await screen.findByRole('region', { name: 'Day 2 · 21 Jan 2027' })).toBeInTheDocument()
    })
  })

  describe('one column at phone width', () => {
    it('keeps every control at least 44px tall', async () => {
      servePlan([todo('Book bus'), entry('Trek', 3)])
      const user = await openPlan()
      await screen.findByRole('checkbox', { name: 'Book bus' })
      // jsdom has no layout, so the guarantee is the min-h-11 / size-11 class on each control.
      const controls = [screen.getByRole('tab', { name: 'Chat' }), screen.getByRole('tab', { name: 'Plan' }), screen.getByRole('button', { name: 'Book bus, edit' }), screen.getByRole('button', { name: 'Add day' }), screen.getByRole('button', { name: 'Add entry to Day 3' })]
      for (const control of controls) expect(control.className, control.textContent ?? '').toMatch(/min-h-11|btn-sm|size-11/)
      expect(screen.getByRole('checkbox', { name: 'Book bus' }).closest('label')!.className).toMatch(/size-11|min-h-11/)
      await user.click(screen.getByRole('button', { name: 'Book bus, edit' }))
      for (const name of ['Save', 'Delete', 'Cancel']) expect(screen.getByRole('button', { name }).className).toMatch(/btn-sm|min-h-11/)
    })
  })
})
