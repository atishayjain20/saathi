import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, chatMessage, completeUser, groupDetail, groupMember, groupRequester, renderApp, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'

const answer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })
const noContent = () => new HttpResponse(null, { status: 204 })

/** Serve the group endpoints. `detail` is a function so a test can change what the next reload sees. */
function serveGroup(detail: () => unknown = () => groupDetail('g1'), messages: unknown[] = [chatMessage('m1', 'I booked the 9pm bus', 'h1'), chatMessage('m2', 'Great, see you there', completeUser.id), chatMessage('m3', 'Which seat?', 'm3')]) {
  const asked = { detail: 0, messageUrls: [] as URL[] }
  server.use(
    http.get(`${API}/groups/g1`, () => (asked.detail++, HttpResponse.json(detail() as object))),
    http.get(`${API}/groups/g1/messages`, ({ request }) => (asked.messageUrls.push(new URL(request.url)), HttpResponse.json(messages))),
  )
  return asked
}
/** Opens the page and waits for its messages too, so no request is still in flight when the test ends and the next one starts. */
const open = async ({ messages = true } = {}) => {
  renderApp('/groups/g1')
  await screen.findByRole('heading', { name: 'Manali group' })
  if (messages) await vi.waitFor(() => expect(screen.queryByRole('list', { name: 'Messages' }) ?? screen.queryByText(/no messages yet/i)).toBeTruthy())
}
const serverSends = async (event: string, payload?: unknown) => {
  const socket = await connectedSocket()
  await act(async () => socket.emit(event, payload))
}
const hostDetail = (over: Record<string, unknown> = {}) =>
  groupDetail('g1', { isHost: true, host: { id: 'u1', name: 'Asha Rao', photoUrl: null }, members: [groupMember('u1', 'Asha Rao', { isHost: true }), groupMember('m2', 'Kabir Shah', { gender: 'MALE' })], memberCount: 2, ...over })

describe('Group page', () => {
  beforeEach(() => {
    localStorage.removeItem('saathi.safetyTipSeen.g1')
    signedInAs(completeUser)
  })

  it('offers suggested questions before I have written in the group', async () => {
    serveGroup(undefined, [chatMessage('m1', 'I booked the 9pm bus', 'h1')])
    await open()
    expect(within(screen.getByRole('group', { name: 'Suggested questions' })).getByRole('button', { name: 'Train or bus?' })).toBeInTheDocument()
  })

  it('has no suggested questions once I have written in the group', async () => {
    serveGroup()
    await open()
    expect(screen.queryByRole('group', { name: 'Suggested questions' })).not.toBeInTheDocument()
  })

  describe('a member sees', () => {
    it('the trip and the size of the group, the Chats tab as current, and the safety tip', async () => {
      serveGroup()
      await open()
      expect(screen.getByText(/Jaipur → Manali · 20–24 Jan 2027 · Bus/)).toBeInTheDocument()
      expect(screen.getByText('3 of 6')).toBeInTheDocument()
      expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Chats' })).toHaveAttribute('aria-current', 'true')
      expect(screen.getByRole('note')).toHaveTextContent(/meet in public places/i)
      expect(screen.getByRole('link', { name: 'Back to Chats' })).toHaveAttribute('href', '/requests')
    })

    it('the messages with the sender named above each other person\'s message, and no phone sharing', async () => {
      const asked = serveGroup()
      await open()
      const list = await screen.findByRole('list', { name: 'Messages' })
      const [first, mine, third] = within(list).getAllByRole('listitem')
      expect(first).toHaveTextContent('Meera Nair')
      expect(first).toHaveTextContent('I booked the 9pm bus')
      expect(mine).toHaveTextContent('Great, see you there')
      expect(mine).not.toHaveTextContent('Asha Rao')
      expect(third).toHaveTextContent('Kabir Shah')
      expect(asked.messageUrls[0].searchParams.get('limit')).toBe('50')
      expect(screen.queryByRole('region', { name: 'Contact details' })).not.toBeInTheDocument()
      expect(screen.queryByText(/share my phone number/i)).not.toBeInTheDocument()
    })

    it('a sender who has left the group as "Former member"', async () => {
      serveGroup(() => groupDetail('g1'), [chatMessage('m1', 'Bye all', 'gone-1')])
      await open()
      expect(within(await screen.findByRole('list', { name: 'Messages' })).getByText('Former member')).toBeInTheDocument()
    })

    it('a message from a deleted account as "Message deleted"', async () => {
      serveGroup(() => groupDetail('g1'), [{ id: 'm1', senderId: 'h1', body: null, deleted: true, createdAt: '2027-01-06T09:30:00.000Z' }])
      await open()
      expect(await screen.findByText('Message deleted')).toBeInTheDocument()
    })
  })

  describe('chatting', () => {
    it('sends a message to the group and shows it', async () => {
      serveGroup()
      let body: unknown
      server.use(http.post(`${API}/groups/g1/messages`, async ({ request }) => ((body = await request.json()), HttpResponse.json(chatMessage('m9', 'On my way', completeUser.id), { status: 201 }))))
      const user = userEvent.setup()
      await open()
      await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'On my way')
      await user.click(screen.getByRole('button', { name: 'Send' }))
      expect(await screen.findByText('On my way')).toBeInTheDocument()
      expect(body).toEqual({ body: 'On my way' })
    })

    it('shows the server reason when a message cannot be sent', async () => {
      serveGroup()
      server.use(http.post(`${API}/groups/g1/messages`, () => answer(429, 'You are sending messages too fast')))
      const user = userEvent.setup()
      await open()
      await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Hi')
      await user.click(screen.getByRole('button', { name: 'Send' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('You are sending messages too fast')
    })

    it('adds a live group-message for this group, ignores another group\'s, and reads the group on the server', async () => {
      const asked = serveGroup()
      await open()
      await screen.findByRole('list', { name: 'Messages' })
      const before = asked.messageUrls.length
      await serverSends('group-message', { tripId: 'other', message: chatMessage('x1', 'Not for this group', 'h1') })
      expect(screen.queryByText('Not for this group')).not.toBeInTheDocument()
      await serverSends('group-message', { tripId: 'g1', message: chatMessage('x2', 'Bus is here', 'h1') })
      expect(await screen.findByText('Bus is here')).toBeInTheDocument()
      expect(screen.getByText(/new message from meera nair: bus is here/i).closest('[aria-live="polite"]')).not.toBeNull()
      await vi.waitFor(() => expect(asked.messageUrls.length).toBe(before + 1))
    })

    it('reloads the latest messages after the connection comes back', async () => {
      const asked = serveGroup()
      await open()
      await screen.findByRole('list', { name: 'Messages' })
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      await vi.waitFor(() => expect(asked.messageUrls.length).toBeGreaterThan(1))
    })
  })

  describe('members', () => {
    it('lists everyone with Report and Block for each other person, and nothing for myself', async () => {
      serveGroup()
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: /members/i }))
      const dialog = await screen.findByRole('dialog', { name: 'Members' })
      const rows = within(dialog).getAllByRole('listitem')
      expect(rows).toHaveLength(3)
      expect(rows[0]).toHaveTextContent('Meera Nair')
      expect(rows[0]).toHaveTextContent('Host')
      expect(within(rows[0]).getByRole('button', { name: 'Report Meera Nair' })).toBeInTheDocument()
      expect(within(rows[0]).getByRole('button', { name: 'Block Meera Nair' })).toBeInTheDocument()
      expect(rows[1]).toHaveTextContent('Asha Rao')
      expect(within(rows[1]).queryByRole('button')).not.toBeInTheDocument()
      expect(within(dialog).queryByRole('button', { name: /remove/i })).not.toBeInTheDocument()
    })

    it('Report opens the shared report dialog for that person', async () => {
      serveGroup()
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: /members/i }))
      await user.click(within(await screen.findByRole('dialog', { name: 'Members' })).getByRole('button', { name: 'Report Kabir Shah' }))
      expect(await screen.findByRole('dialog', { name: /report kabir shah/i })).toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Members' })).not.toBeInTheDocument()
    })

    it('Block asks first, blocks the person, and reloads the group', async () => {
      const asked = serveGroup()
      let body: unknown
      server.use(http.post(`${API}/blocks`, async ({ request }) => ((body = await request.json()), noContent())))
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: /members/i }))
      await user.click(within(await screen.findByRole('dialog', { name: 'Members' })).getByRole('button', { name: 'Block Kabir Shah' }))
      const dialog = await screen.findByRole('dialog', { name: /block kabir shah/i })
      expect(body).toBeUndefined()
      const before = asked.detail
      await user.click(within(dialog).getByRole('button', { name: 'Yes, block' }))
      await vi.waitFor(() => expect(body).toEqual({ userId: 'm3' }))
      await vi.waitFor(() => expect(asked.detail).toBeGreaterThan(before))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('the host can Remove a member after being told it is final', async () => {
      let members = [groupMember('u1', 'Asha Rao', { isHost: true }), groupMember('m2', 'Kabir Shah', { gender: 'MALE' })]
      serveGroup(() => hostDetail({ members, memberCount: members.length }))
      const removed = vi.fn()
      server.use(http.post(`${API}/groups/g1/members/m2/remove`, () => (removed(), (members = members.slice(0, 1)), noContent())))
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: /members/i }))
      await user.click(within(await screen.findByRole('dialog', { name: 'Members' })).getByRole('button', { name: 'Remove Kabir Shah' }))
      const dialog = await screen.findByRole('dialog', { name: /remove kabir shah/i })
      expect(dialog).toHaveTextContent(/final/i)
      expect(dialog).toHaveTextContent(/cannot ask to join this group again/i)
      expect(removed).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, remove' }))
      await vi.waitFor(() => expect(screen.getByText('1 of 6')).toBeInTheDocument())
      expect(removed).toHaveBeenCalledOnce()
    })

    it('the host has no Remove or Report for themselves', async () => {
      serveGroup(() => hostDetail())
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: /members/i }))
      const rows = within(await screen.findByRole('dialog', { name: 'Members' })).getAllByRole('listitem')
      expect(within(rows[0]).queryByRole('button')).not.toBeInTheDocument()
      expect(within(rows[1]).getByRole('button', { name: 'Remove Kabir Shah' })).toBeInTheDocument()
    })
  })

  describe('leaving and closing', () => {
    it('a member leaves after being told it is final, and goes back to Chats', async () => {
      serveGroup()
      const left = vi.fn()
      server.use(
        http.post(`${API}/groups/g1/leave`, () => (left(), noContent())),
        http.get(`${API}/requests`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: 'More' }))
      await user.click(screen.getByRole('button', { name: 'Leave group' }))
      const dialog = await screen.findByRole('dialog', { name: 'Leave this group?' })
      expect(dialog).toHaveTextContent(/final/i)
      expect(dialog).toHaveTextContent(/cannot ask to join this group again/i)
      expect(left).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, leave group' }))
      expect(await screen.findByRole('heading', { name: 'Chats' })).toBeInTheDocument()
      expect(left).toHaveBeenCalledOnce()
    })

    it('the host has no Leave, only "Close trip and end group"', async () => {
      serveGroup(() => hostDetail())
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: 'More' }))
      expect(screen.queryByRole('button', { name: 'Leave group' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Close trip and end group' })).toBeInTheDocument()
    })

    it('the host closes the trip, and the group page then shows the group as ended', async () => {
      let ended = false
      serveGroup(() => hostDetail({ ended }))
      const closed = vi.fn()
      server.use(http.post(`${API}/trips/g1/close`, () => (closed(), (ended = true), noContent())))
      const user = userEvent.setup()
      await open()
      await user.click(screen.getByRole('button', { name: 'More' }))
      await user.click(screen.getByRole('button', { name: 'Close trip and end group' }))
      const dialog = await screen.findByRole('dialog', { name: 'Close the trip and end the group?' })
      expect(dialog).toHaveTextContent(/ends the group chat for everyone/i)
      expect(closed).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, close trip' }))
      expect(await screen.findByText('This group has ended.')).toBeInTheDocument()
      expect(closed).toHaveBeenCalledOnce()
    })
  })

  describe('join requests (host)', () => {
    const pending = () => [groupRequester('p1', 'Rohan Mehta'), groupRequester('p2', 'Tara Singh', { gender: 'FEMALE', age: 27, bio: null })]
    /** A host page whose requests and members follow what the server has done. */
    function serveHost(initial = pending(), over: Record<string, unknown> = {}) {
      const state = { pending: initial, members: [groupMember('u1', 'Asha Rao', { isHost: true })] }
      serveGroup(() => hostDetail({ pending: state.pending, members: state.members, memberCount: state.members.length, pendingCount: state.pending.length, ...over }))
      return state
    }
    const openRequests = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: /join request/i }))
      return screen.findByRole('dialog', { name: 'Join requests' })
    }

    it('shows a button with the number of requests only when some are waiting', async () => {
      serveHost([])
      await open()
      expect(screen.queryByRole('button', { name: /join request/i })).not.toBeInTheDocument()
    })

    it('shows the requester\'s habits, interests, prompts and "Instagram linked" so the host can decide', async () => {
      serveHost([groupRequester('p1', 'Rohan Mehta', { travelStyle: 'BUDGET', smoking: 'NO', interests: ['TREKKING'], prompts: [{ promptId: 'ASK_ME', answer: 'Monsoon treks' }], instagramLinked: true })])
      const user = userEvent.setup()
      await open()
      const rohan = within(await openRequests(user)).getByRole('listitem', { name: 'Rohan Mehta' })
      expect(rohan).toHaveTextContent("Budget · Doesn't smoke")
      expect(rohan).toHaveTextContent('Trekking')
      expect(rohan).toHaveTextContent('Ask me about…')
      expect(rohan).toHaveTextContent('Monsoon treks')
      expect(rohan).toHaveTextContent('Instagram linked')
    })

    it('says "1 join request" for one', async () => {
      serveHost([groupRequester('p1', 'Rohan Mehta')])
      await open()
      expect(screen.getByRole('button', { name: '1 join request' })).toBeInTheDocument()
    })

    it('shows each requester\'s card profile with Approve and Decline, and says declining is final', async () => {
      serveHost()
      const user = userEvent.setup()
      await open()
      expect(screen.getByRole('button', { name: '2 join requests' })).toBeInTheDocument()
      const dialog = await openRequests(user)
      const rohan = within(dialog).getByRole('listitem', { name: 'Rohan Mehta' })
      for (const text of ['31, Male', 'Pune, Maharashtra', 'English, Marathi', 'Trekker.']) expect(rohan).toHaveTextContent(text)
      expect(within(rohan).getByRole('img', { name: 'Verified' })).toBeInTheDocument()
      expect(within(rohan).getByRole('button', { name: 'Approve Rohan Mehta' })).toBeEnabled()
      expect(within(rohan).getByRole('button', { name: 'Decline Rohan Mehta' })).toBeEnabled()
      expect(dialog).toHaveTextContent(/declining is final/i)
    })

    it('Approve adds the person to the group, drops the request and moves focus on', async () => {
      const state = serveHost()
      const approved = vi.fn()
      server.use(
        http.post(`${API}/groups/g1/requests/p1/approve`, () => {
          approved()
          state.pending = state.pending.slice(1)
          state.members = [...state.members, groupMember('p1', 'Rohan Mehta', { gender: 'MALE' })]
          return noContent()
        }),
      )
      const user = userEvent.setup()
      await open()
      const dialog = await openRequests(user)
      await user.click(within(dialog).getByRole('button', { name: 'Approve Rohan Mehta' }))
      await vi.waitFor(() => expect(within(dialog).queryByRole('listitem', { name: 'Rohan Mehta' })).not.toBeInTheDocument())
      expect(approved).toHaveBeenCalledOnce()
      expect(within(dialog).getByRole('listitem', { name: 'Tara Singh' })).toHaveFocus()
      await vi.waitFor(() => expect(screen.getByText('2 of 6')).toBeInTheDocument())
    })

    it('Decline drops the request without adding anyone', async () => {
      const state = serveHost()
      const declined = vi.fn()
      server.use(http.post(`${API}/groups/g1/requests/p2/decline`, () => (declined(), (state.pending = state.pending.slice(0, 1)), noContent())))
      const user = userEvent.setup()
      await open()
      const dialog = await openRequests(user)
      await user.click(within(dialog).getByRole('button', { name: 'Decline Tara Singh' }))
      await vi.waitFor(() => expect(within(dialog).queryByRole('listitem', { name: 'Tara Singh' })).not.toBeInTheDocument())
      expect(declined).toHaveBeenCalledOnce()
      expect(screen.getByText('1 of 6')).toBeInTheDocument()
    })

    it('after the last request is dealt with, says so and keeps focus in the dialog', async () => {
      const state = serveHost([groupRequester('p1', 'Rohan Mehta')])
      server.use(http.post(`${API}/groups/g1/requests/p1/decline`, () => ((state.pending = []), noContent())))
      const user = userEvent.setup()
      await open()
      const dialog = await openRequests(user)
      await user.click(within(dialog).getByRole('button', { name: 'Decline Rohan Mehta' }))
      expect(await within(dialog).findByText('No requests are waiting.')).toBeInTheDocument()
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    })

    it('on a 409 shows the reason on that request and reloads the group', async () => {
      const state = serveHost()
      server.use(
        http.post(`${API}/groups/g1/requests/p1/approve`, () => {
          state.pending = state.pending.slice(1)
          return answer(409, 'This request is no longer available')
        }),
      )
      const user = userEvent.setup()
      await open()
      const dialog = await openRequests(user)
      await user.click(within(dialog).getByRole('button', { name: 'Approve Rohan Mehta' }))
      expect(await within(dialog).findByText('This request is no longer available')).toBeInTheDocument()
      await vi.waitFor(() => expect(within(dialog).queryByRole('listitem', { name: 'Rohan Mehta' })).not.toBeInTheDocument())
    })

    it('a full group cannot approve: Approve is off, with the reason, and Decline still works', async () => {
      serveHost(pending(), { memberCount: 6 })
      const user = userEvent.setup()
      await open()
      const dialog = await openRequests(user)
      expect(within(dialog).getByRole('button', { name: 'Approve Rohan Mehta' })).toBeDisabled()
      expect(within(dialog).getByRole('button', { name: 'Decline Rohan Mehta' })).toBeEnabled()
      expect(dialog).toHaveTextContent(/group is full/i)
    })

    it('a member who is not the host sees no requests button', async () => {
      serveGroup()
      await open()
      expect(screen.queryByRole('button', { name: /join request/i })).not.toBeInTheDocument()
    })
  })

  describe('Chat and Plan tabs', () => {
    it('a member switches between the group conversation and the group plan', async () => {
      serveGroup()
      server.use(http.get(`${API}/groups/g1/plan`, () => HttpResponse.json({ items: [], readOnly: false })))
      const user = userEvent.setup()
      await open()
      expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true')
      await user.click(screen.getByRole('tab', { name: 'Plan' }))
      expect(await screen.findByRole('heading', { name: 'Checklist' })).toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Chat' }))
      expect(await screen.findByRole('list', { name: 'Messages' })).toBeInTheDocument()
    })
  })

  describe('when the group is no longer open to me', () => {
    it('an ended group says so, has no message box, and asks for no messages', async () => {
      const asked = serveGroup(() => groupDetail('g1', { ended: true }))
      await open({ messages: false })
      expect(await screen.findByText('This group has ended.')).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
      expect(asked.messageUrls).toEqual([])
    })

    it('an ended group keeps its Plan tab, read-only, next to the ended notice', async () => {
      serveGroup(() => groupDetail('g1', { ended: true }))
      server.use(http.get(`${API}/groups/g1/plan`, () => HttpResponse.json({ items: [], readOnly: true })))
      const user = userEvent.setup()
      await open({ messages: false })
      expect(await screen.findByText('This group has ended.')).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Plan' }))
      expect(await screen.findByText(/read-only because the group ended/)).toBeInTheDocument()
      expect(screen.queryByText('This group has ended.')).not.toBeInTheDocument()
    })

    it('a group I am not in (404) says I am no longer in it, with a way back to Chats', async () => {
      server.use(http.get(`${API}/groups/g1`, () => answer(404, 'Group not found')))
      renderApp('/groups/g1')
      expect(await screen.findByRole('alert')).toHaveTextContent('You are no longer in this group')
      expect(screen.getByRole('link', { name: 'Back to Chats' })).toHaveAttribute('href', '/requests')
    })

    it('shows that when a group-updated reload finds I was removed', async () => {
      let removed = false
      server.use(
        http.get(`${API}/groups/g1`, () => (removed ? answer(404, 'Group not found') : HttpResponse.json(groupDetail('g1')))),
        http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
      )
      await open()
      removed = true
      await serverSends('group-updated', { tripId: 'g1' })
      expect(await screen.findByRole('alert')).toHaveTextContent('You are no longer in this group')
    })

    it('reloads the group on group-updated for this group only, and after a reconnect', async () => {
      const asked = serveGroup()
      await open()
      const before = asked.detail
      await serverSends('group-updated', { tripId: 'other' })
      expect(asked.detail).toBe(before)
      await serverSends('group-updated', { tripId: 'g1' })
      await vi.waitFor(() => expect(asked.detail).toBe(before + 1))
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      await vi.waitFor(() => expect(asked.detail).toBe(before + 2))
    })

    it('a failed load shows the reason and Try again', async () => {
      server.use(http.get(`${API}/groups/g1`, () => HttpResponse.error()))
      renderApp('/groups/g1')
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
    })
  })
})
