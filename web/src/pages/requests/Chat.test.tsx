import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { API, chatMessage, completeUser, renderApp, requestItem, signedInAs } from '../../test/utils'
import { connectedSocket } from '../../test/fakeSocket'
import { server } from '../../test/setup'
import { servePush, stubPushBrowser } from '../../test/push'

const opened = vi.hoisted(() => vi.fn())
vi.mock('../../safety/sos', async (original) => ({ ...(await original<typeof import('../../safety/sos')>()), openUri: opened }))

const detail = (over: Record<string, unknown> = {}) => ({
  ...requestItem('r1'),
  phoneSharedByMe: false,
  phoneSharedByOther: false,
  otherPhone: null,
  otherInstagram: null,
  ...over,
})

/** Serve the chat endpoints. `pages` are answered in order, oldest page last. Returns what the browser asked. */
function serveChat(request = detail(), messages: unknown[][] = [[chatMessage('m1', 'Hello Asha'), chatMessage('m2', 'Are you free on the 20th?')]]) {
  const asked = { messageUrls: [] as URL[], detailCalls: 0 }
  server.use(
    http.get(`${API}/requests/r1`, () => (asked.detailCalls++, HttpResponse.json(request))),
    http.get(`${API}/requests/r1/messages`, ({ request: req }) => {
      asked.messageUrls.push(new URL(req.url))
      return HttpResponse.json(messages[asked.messageUrls.length - 1] ?? [])
    }),
  )
  return asked
}
const openChat = async () => {
  renderApp('/chat/r1')
  await screen.findByRole('heading', { name: /meera nair/i })
}
const dialogOf = (name: RegExp) => screen.findByRole('dialog', { name })

const serverSends = async (event: string, payload?: unknown) => {
  const socket = await connectedSocket()
  await act(async () => socket.emit(event, payload))
}

describe('Chat', () => {
  beforeEach(() => {
    localStorage.removeItem('saathi.safetyTipSeen.r1')
    signedInAs(completeUser)
  })

  describe('notifications card', () => {
    it('offers to turn notifications on, naming the other person, and turning on registers this device', async () => {
      stubPushBrowser()
      const calls = servePush()
      serveChat()
      const user = userEvent.setup()
      await openChat()
      const region = await screen.findByRole('region', { name: 'Notifications' })
      expect(region).toHaveTextContent('Get notified when Meera Nair replies?')
      await user.click(within(region).getByRole('button', { name: 'Turn on' }))
      await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument())
      expect(calls.registered).toHaveLength(1)
    })

    it('"Not now" hides it and is remembered on this device', async () => {
      stubPushBrowser()
      servePush()
      serveChat()
      const user = userEvent.setup()
      await openChat()
      await user.click(within(await screen.findByRole('region', { name: 'Notifications' })).getByRole('button', { name: 'Not now' }))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
      expect(localStorage.getItem('saathi.pushPromptDismissed')).toBe('yes')
    })

    it('is not shown when push is off on the server', async () => {
      stubPushBrowser()
      servePush({ webPushKey: null, fcm: false })
      serveChat()
      await openChat()
      await screen.findByText('Hello Asha')
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })
  })

  it('reads a new message that arrives while the chat is open, so the Chats badge does not stay', async () => {
    let unread = 0
    let messageCalls = 0
    server.use(
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: unread })),
      http.get(`${API}/requests/r1`, () => HttpResponse.json(detail())),
      http.get(`${API}/requests/r1/messages`, () => {
        messageCalls++
        unread = 0 // the server marks the chat read when its messages are fetched
        return HttpResponse.json([chatMessage('m1', 'Hello Asha')])
      }),
    )
    await openChat()
    await screen.findByText('Hello Asha')
    expect(messageCalls).toBe(1)
    unread = 1 // the server made a notification for the new message
    await serverSends('notification', { type: 'MESSAGE', requestId: 'r1' })
    await vi.waitFor(() => expect(messageCalls).toBe(2))
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Chats' })).toBeInTheDocument()
    await serverSends('notification', { type: 'MESSAGE', requestId: 'other' })
    expect(messageCalls).toBe(2)
  })

  it('shows the other person and the trip in the header and loads the latest 50 messages, oldest first', async () => {
    const asked = serveChat()
    await openChat()
    expect(screen.getByRole('heading', { name: /^Meera Nair/ })).toBeInTheDocument()
    expect(screen.getByText(/Jaipur → Manali/)).toBeInTheDocument()
    expect(screen.getByText(/20–24 Jan 2027/)).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Messages' })
    const bodies = within(list).getAllByRole('listitem').map((li) => li.textContent)
    expect(bodies[0]).toContain('Hello Asha')
    expect(bodies[1]).toContain('Are you free on the 20th?')
    expect(asked.messageUrls[0].searchParams.get('limit')).toBe('50')
    expect(asked.messageUrls[0].searchParams.has('before')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Load earlier' })).not.toBeInTheDocument()
  })

  describe('same train', () => {
    const sameTrain = (over = {}) => ({ number: '12951', name: 'Rajdhani', date: '2027-01-20', myCoach: 'B4', otherCoach: 'B6', ...over })

    it('shows the train and both coaches under the trip line', async () => {
      serveChat(detail({ sameTrain: sameTrain() }))
      await openChat()
      expect(screen.getByText('Same train 12951 · You B4 · Meera Nair B6')).toBeInTheDocument()
    })

    it('says "Same coach B4" when both are in the same coach', async () => {
      serveChat(detail({ sameTrain: sameTrain({ otherCoach: 'B4' }) }))
      await openChat()
      expect(screen.getByText(/Same coach B4/)).toBeInTheDocument()
      expect(screen.getByText(/Same coach B4/)).toHaveTextContent(/Same train 12951/)
      expect(screen.queryByText(/You B4/)).not.toBeInTheDocument()
    })

    it('shows only the train when a coach is not known yet (waitlist)', async () => {
      serveChat(detail({ sameTrain: sameTrain({ myCoach: null }) }))
      await openChat()
      expect(screen.getByText('Same train 12951')).toBeInTheDocument()
      expect(screen.queryByText(/same coach|You B/)).not.toBeInTheDocument()
    })

    it('shows nothing when the match is not on the same train', async () => {
      serveChat(detail({ sameTrain: null }))
      await openChat()
      expect(screen.queryByText(/same train|same coach/i)).not.toBeInTheDocument()
    })

    it('shows nothing when the server does not send the field', async () => {
      serveChat()
      await openChat()
      expect(screen.queryByText(/same train|same coach/i)).not.toBeInTheDocument()
    })
  })

  describe('suggested questions', () => {
    const suggestions = () => screen.queryByRole('group', { name: 'Suggested questions' })

    it('shows them until I send my first message, even after the other person wrote, and a tap fills the box without sending', async () => {
      serveChat(detail(), [[chatMessage('m1', 'Hello!')]])
      let posts = 0
      server.use(http.post(`${API}/requests/r1/messages`, () => (posts++, HttpResponse.json(chatMessage('m2', 'Train or bus?', completeUser.id), { status: 201 }))))
      const user = userEvent.setup()
      await openChat()
      const group = await screen.findByRole('group', { name: 'Suggested questions' })
      for (const text of ['Train or bus?', "What's your budget?"]) expect(within(group).getByRole('button', { name: text })).toBeInTheDocument()
      await user.click(within(group).getByRole('button', { name: 'Train or bus?' }))
      expect(screen.getByLabelText('Message')).toHaveValue('Train or bus?')
      expect(screen.getByLabelText('Message')).toHaveFocus()
      expect(posts).toBe(0)
      await user.click(screen.getByRole('button', { name: 'Send' }))
      await vi.waitFor(() => expect(suggestions()).not.toBeInTheDocument())
      expect(posts).toBe(1)
    })

    it('hides them while I am typing, so a tap can never replace my own words, and brings them back when the box is empty', async () => {
      serveChat(detail(), [[chatMessage('m1', 'Hello!')]])
      const user = userEvent.setup()
      await openChat()
      await screen.findByRole('group', { name: 'Suggested questions' })
      await user.type(screen.getByLabelText('Message'), 'Hi')
      expect(suggestions()).not.toBeInTheDocument()
      await user.clear(screen.getByLabelText('Message'))
      expect(suggestions()).toBeInTheDocument()
    })

    it('does not show them once I have sent a message', async () => {
      serveChat(detail(), [[chatMessage('m1', 'Mine', completeUser.id), chatMessage('m2', 'Theirs')]])
      await openChat()
      await screen.findByRole('list', { name: 'Messages' })
      expect(suggestions()).not.toBeInTheDocument()
    })

    it('does not show them in a long chat with earlier pages, where my messages may not be loaded', async () => {
      serveChat(detail(), [Array.from({ length: 50 }, (_, i) => chatMessage(`m${i}`, `Theirs ${i}`))])
      await openChat()
      await screen.findByRole('button', { name: 'Load earlier' })
      expect(suggestions()).not.toBeInTheDocument()
    })
  })

  it('marks my own messages as from "You"', async () => {
    serveChat(detail(), [[chatMessage('m1', 'Mine', completeUser.id), chatMessage('m2', 'Theirs')]])
    await openChat()
    const [mine, theirs] = within(await screen.findByRole('list', { name: 'Messages' })).getAllByRole('listitem')
    expect(mine).toHaveTextContent('You')
    expect(theirs).toHaveTextContent('Meera Nair')
  })

  it('names the sender for screen readers inside each bubble', async () => {
    serveChat(detail(), [[chatMessage('m1', 'Mine', completeUser.id), chatMessage('m2', 'Theirs')]])
    await openChat()
    const [mine, theirs] = within(await screen.findByRole('list', { name: 'Messages' })).getAllByRole('listitem')
    expect(within(mine).getByText('You:')).toBeInTheDocument()
    expect(within(theirs).getByText('Meera Nair:')).toBeInTheDocument()
  })

  it('puts a day separator inside the first message of each day, never as its own list item', async () => {
    const at = (id: string, iso: string) => ({ ...chatMessage(id, `Body ${id}`), createdAt: iso })
    serveChat(detail(), [[at('m1', '2027-01-05T12:00:00.000Z'), at('m2', '2027-01-05T13:00:00.000Z'), at('m3', '2027-01-06T12:00:00.000Z')]])
    await openChat()
    const items = within(await screen.findByRole('list', { name: 'Messages' })).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('5 Jan 2027')
    expect(items[1]).not.toHaveTextContent('Jan 2027')
    expect(items[2]).toHaveTextContent('6 Jan 2027')
  })

  it('describes the message box with the Enter and Shift+Enter hint', async () => {
    serveChat()
    await openChat()
    expect(await screen.findByLabelText('Message')).toHaveAccessibleDescription('Enter sends. Shift+Enter starts a new line.')
  })

  it('offers "Load earlier" after a full page and prepends the older messages using before=<oldest id>', async () => {
    const full = Array.from({ length: 50 }, (_, i) => chatMessage(`m${i + 51}`, `Newer ${i + 51}`))
    const asked = serveChat(detail())
    // Answer by URL, not call order: a socket reconnect can reload the latest page at any time.
    server.use(
      http.get(`${API}/requests/r1/messages`, ({ request: req }) => {
        const url = new URL(req.url)
        asked.messageUrls.push(url)
        return HttpResponse.json(url.searchParams.has('before') ? [chatMessage('m50', 'Much older')] : full)
      }),
    )
    const user = userEvent.setup()
    await openChat()
    await user.click(await screen.findByRole('button', { name: 'Load earlier' }))
    expect(await screen.findByText('Much older')).toBeInTheDocument()
    expect(asked.messageUrls.find((url) => url.searchParams.has('before'))?.searchParams.get('before')).toBe('m51')
    const items = within(screen.getByRole('list', { name: 'Messages' })).getAllByRole('listitem')
    expect(items).toHaveLength(51)
    expect(items[0]).toHaveTextContent('Much older')
    expect(screen.queryByRole('button', { name: 'Load earlier' })).not.toBeInTheDocument()
  })

  it('sends with Enter, adds the message, clears the box and keeps Shift+Enter for a new line', async () => {
    serveChat()
    let body: unknown
    server.use(http.post(`${API}/requests/r1/messages`, async ({ request }) => ((body = await request.json()), HttpResponse.json(chatMessage('m3', 'Line one\nLine two', completeUser.id), { status: 201 }))))
    const user = userEvent.setup()
    await openChat()
    const box = await screen.findByLabelText('Message')
    expect(box).toHaveAttribute('maxlength', '2000')
    await user.type(box, 'Line one{Shift>}{Enter}{/Shift}Line two')
    expect(box).toHaveValue('Line one\nLine two')
    await user.keyboard('{Enter}')
    await vi.waitFor(() => expect(box).toHaveValue(''))
    expect(body).toEqual({ body: 'Line one\nLine two' })
    expect(within(screen.getByRole('list', { name: 'Messages' })).getAllByRole('listitem')).toHaveLength(3)
  })

  it('sends with the Send button, and does not send an empty message', async () => {
    serveChat()
    const posted = vi.fn()
    server.use(http.post(`${API}/requests/r1/messages`, () => (posted(), HttpResponse.json(chatMessage('m3', 'Hi'), { status: 201 }))))
    const user = userEvent.setup()
    await openChat()
    await user.click(await screen.findByRole('button', { name: 'Send' }))
    await user.type(screen.getByLabelText('Message'), '   {Enter}')
    expect(posted).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Message'), 'Hi')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1))
  })

  it('disables the box and button while sending, so a message cannot go twice', async () => {
    serveChat()
    const posted = vi.fn()
    server.use(http.post(`${API}/requests/r1/messages`, async () => (posted(), await delay(100), HttpResponse.json(chatMessage('m3', 'Hi'), { status: 201 }))))
    const user = userEvent.setup()
    await openChat()
    const box = await screen.findByLabelText('Message')
    await user.type(box, 'Hi{Enter}')
    expect(box).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await user.keyboard('{Enter}')
    await vi.waitFor(() => expect(box).toBeEnabled())
    expect(posted).toHaveBeenCalledTimes(1)
  })

  it('keeps the draft and shows the server message when sending fails (rate limit)', async () => {
    serveChat()
    server.use(http.post(`${API}/requests/r1/messages`, () => HttpResponse.json({ statusCode: 429, message: 'You are sending messages too fast' }, { status: 429 })))
    const user = userEvent.setup()
    await openChat()
    const box = await screen.findByLabelText('Message')
    await user.type(box, 'Hi{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('You are sending messages too fast')
    expect(box).toHaveValue('Hi')
    expect(box).toBeEnabled()
  })

  describe('live messages', () => {
    it('adds a message that arrives on the socket and announces it in a polite live region', async () => {
      serveChat()
      await openChat()
      await screen.findByRole('list', { name: 'Messages' })
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'r1', message: chatMessage('m9', 'On my way!') }))
      expect(await screen.findByText('On my way!')).toBeInTheDocument()
      expect(screen.getByText('New message from Meera Nair: On my way!').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    })

    it('ignores a message for another chat and does not show the same message twice', async () => {
      serveChat()
      await openChat()
      await screen.findByRole('list', { name: 'Messages' })
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'other', message: chatMessage('x1', 'Not for this chat') }))
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'r1', message: chatMessage('m2', 'Are you free on the 20th?') }))
      expect(screen.queryByText('Not for this chat')).not.toBeInTheDocument()
      expect(screen.getAllByText('Are you free on the 20th?')).toHaveLength(1)
    })

    it('does not show my own sent message twice when the socket echoes it', async () => {
      serveChat()
      const sent = chatMessage('m3', 'Hi there', completeUser.id)
      server.use(http.post(`${API}/requests/r1/messages`, () => HttpResponse.json(sent, { status: 201 })))
      const user = userEvent.setup()
      await openChat()
      await user.type(await screen.findByLabelText('Message'), 'Hi there{Enter}')
      await screen.findByText('Hi there')
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'r1', message: sent }))
      expect(screen.getAllByText('Hi there')).toHaveLength(1)
    })

    it('scrolls to the newest message only when the reader is already at the bottom', async () => {
      serveChat()
      await openChat()
      const list = await screen.findByRole('list', { name: 'Messages' })
      const scroller = list.parentElement!
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 })
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 300 })

      scroller.scrollTop = 700 // at the bottom
      scroller.dispatchEvent(new Event('scroll'))
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'r1', message: chatMessage('m5', 'one') }))
      await screen.findByText('one')
      expect(scroller.scrollTop).toBe(1000)

      scroller.scrollTop = 100 // reading older messages
      scroller.dispatchEvent(new Event('scroll'))
      await act(async () => (await connectedSocket()).emit('message', { requestId: 'r1', message: chatMessage('m6', 'two') }))
      await screen.findByText('two')
      expect(scroller.scrollTop).toBe(100)
    })

    it('reloads the request when the server says it changed, and closes the box once it is no longer accepted', async () => {
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json(detail({ status: 'CANCELLED' }))))
      await act(async () => (await connectedSocket()).emit('request-updated', { requestId: 'r1', status: 'CANCELLED' }))
      expect(await screen.findByText(/this chat is closed/i)).toBeInTheDocument()
      expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
    })
  })

  describe('deleted accounts and messages', () => {
    it('shows "Message deleted" (muted, italic) for a deleted message and keeps the others', async () => {
      serveChat(detail(), [[{ id: 'm1', senderId: 'o1', body: null, deleted: true, createdAt: '2027-01-06T09:30:00.000Z' }, chatMessage('m2', 'Still here')]])
      await openChat()
      const [gone] = within(await screen.findByRole('list', { name: 'Messages' })).getAllByRole('listitem')
      const note = within(gone).getByText('Message deleted')
      expect(note).toHaveClass('italic')
      expect(screen.getByText('Still here')).toBeInTheDocument()
    })

    it('does not announce a deleted message that arrives live, but still lists it', async () => {
      serveChat()
      await openChat()
      await screen.findByRole('list', { name: 'Messages' })
      await serverSends('message', { requestId: 'r1', message: { id: 'm8', senderId: 'o1', body: null, deleted: true, createdAt: '2027-01-06T09:30:00.000Z' } })
      expect(await screen.findByText('Message deleted')).toBeInTheDocument()
      expect(screen.queryByText(/new message from/i)).not.toBeInTheDocument()
    })

    it('calls a deleted other user "Deleted user" and leaves out the missing age and gender', async () => {
      serveChat(detail({ status: 'CANCELLED', otherUser: { id: 'o1', name: null, age: null, gender: null, photoUrl: null, verified: false } }))
      renderApp('/chat/r1')
      expect(await screen.findByRole('heading', { name: 'Deleted user' })).toBeInTheDocument()
      expect(screen.queryByText(/null|undefined/)).not.toBeInTheDocument()
    })
  })

  describe('after the connection drops and comes back', () => {
    it('shows "Reconnecting…" while disconnected, and hides it once connected again', async () => {
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      expect(screen.queryByText('Reconnecting…')).not.toBeInTheDocument()
      await act(async () => socket.connectionDrops())
      expect(screen.getByText('Reconnecting…')).toBeInTheDocument()
      await act(async () => socket.serverConnects())
      expect(screen.queryByText('Reconnecting…')).not.toBeInTheDocument()
    })

    it('reloads the latest page on reconnect (not on the first connect) and merges it by id, keeping older messages', async () => {
      const asked = serveChat(detail(), [
        [chatMessage('m1', 'Hello Asha'), chatMessage('m2', 'Are you free on the 20th?')],
        [chatMessage('m2', 'Are you free on the 20th?'), chatMessage('m3', 'Sent while you were offline')],
      ])
      await openChat()
      await screen.findByRole('list', { name: 'Messages' })
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects()) // first connect: no reload
      expect(asked.messageUrls).toHaveLength(1)
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      expect(await screen.findByText('Sent while you were offline')).toBeInTheDocument()
      expect(asked.messageUrls).toHaveLength(2)
      expect(asked.messageUrls[1].searchParams.get('limit')).toBe('50')
      expect(asked.messageUrls[1].searchParams.has('before')).toBe(false)
      const items = within(screen.getByRole('list', { name: 'Messages' })).getAllByRole('listitem')
      expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('Hello Asha'), expect.stringContaining('Are you free'), expect.stringContaining('Sent while you were offline')])
    })

    it('reloads the request too, so a phone-share change made while offline shows', async () => {
      const asked = serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      const before = asked.detailCalls
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      await vi.waitFor(() => expect(asked.detailCalls).toBe(before + 1))
    })
  })

  it('shows or hides the other person\'s number live when request-updated arrives for this chat', async () => {
    serveChat()
    await openChat()
    expect(await screen.findByText('Meera Nair has not shared their number.')).toBeInTheDocument()
    server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json(detail({ phoneSharedByOther: true, otherPhone: '+919812345678' }))))
    await serverSends('request-updated', { requestId: 'r1', status: 'ACCEPTED' })
    expect(await screen.findByRole('link', { name: '+919812345678' })).toHaveAttribute('href', 'tel:+919812345678')
    server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json(detail())))
    await serverSends('request-updated', { requestId: 'r1', status: 'ACCEPTED' })
    await vi.waitFor(() => expect(screen.queryByRole('link', { name: '+919812345678' })).not.toBeInTheDocument())
    expect(screen.getByText('Meera Nair has not shared their number.')).toBeInTheDocument()
  })

  it('does not refetch the request for an update about another request', async () => {
    const asked = serveChat()
    await openChat()
    await screen.findByLabelText('Message')
    const before = asked.detailCalls
    await serverSends('request-updated', { requestId: 'other', status: 'CANCELLED' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(asked.detailCalls).toBe(before)
  })

  it('asks for the notifications again after the messages load, so the bell drops', async () => {
    serveChat()
    let unread = 2
    server.use(http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: unread })))
    server.use(http.get(`${API}/requests/r1/messages`, () => ((unread = 0), HttpResponse.json([chatMessage('m1', 'Hello Asha')]))))
    renderApp('/chat/r1')
    await screen.findByText('Hello Asha')
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('keeps a message that arrives before the first page has loaded', async () => {
    serveChat()
    server.use(
      http.get(`${API}/requests/r1/messages`, async () => (await delay(150), HttpResponse.json([chatMessage('m1', 'Hello Asha')]))),
    )
    renderApp('/chat/r1')
    await screen.findByRole('heading', { name: /^Meera Nair/ })
    await act(async () => {}) // let the conversation's effects subscribe before the message is pushed
    await serverSends('message', { requestId: 'r1', message: chatMessage('m7', 'Early bird') })
    expect(await screen.findByText('Hello Asha')).toBeInTheDocument()
    expect(screen.getByText('Early bird')).toBeInTheDocument()
    const items = within(screen.getByRole('list', { name: 'Messages' })).getAllByRole('listitem')
    expect(items).toHaveLength(2)
  })

  it('announces two identical messages in a row (each announcement is a new element)', async () => {
    serveChat()
    await openChat()
    await screen.findByRole('list', { name: 'Messages' })
    await serverSends('message', { requestId: 'r1', message: chatMessage('m7', 'ok') })
    const first = screen.getByText('New message from Meera Nair: ok')
    await serverSends('message', { requestId: 'r1', message: chatMessage('m8', 'ok') })
    const second = screen.getByText('New message from Meera Nair: ok')
    expect(second).not.toBe(first)
    expect(second.closest('[aria-live="polite"]')).not.toBeNull()
  })

  describe('Chat and Plan tabs', () => {
    const servePlanList = (readOnly = false) => server.use(http.get(`${API}/requests/r1/plan`, () => HttpResponse.json({ items: [], readOnly })))

    it('shows Chat selected first, and the Plan tab swaps the conversation for the plan and back', async () => {
      const page = [chatMessage('m1', 'Hello Asha'), chatMessage('m2', 'Are you free on the 20th?')]
      serveChat(detail(), [page, page])
      servePlanList()
      const user = userEvent.setup()
      await openChat()
      const tabs = screen.getByRole('tablist')
      expect(within(tabs).getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true')
      expect(within(tabs).getByRole('tab', { name: 'Plan' })).toHaveAttribute('aria-selected', 'false')
      expect(await screen.findByText('Hello Asha')).toBeInTheDocument()
      await user.click(within(tabs).getByRole('tab', { name: 'Plan' }))
      expect(await screen.findByRole('heading', { name: 'Checklist' })).toBeInTheDocument()
      expect(within(tabs).getByRole('tab', { name: 'Plan' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('tabpanel', { name: 'Plan' })).toContainElement(screen.getByRole('heading', { name: 'Checklist' }))
      expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
      await user.click(within(tabs).getByRole('tab', { name: 'Chat' }))
      expect(await screen.findByText('Hello Asha')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Checklist' })).not.toBeInTheDocument()
    })

    it('does not ask for the plan until the Plan tab is opened', async () => {
      serveChat()
      const asked = vi.fn()
      server.use(http.get(`${API}/requests/r1/plan`, () => (asked(), HttpResponse.json({ items: [], readOnly: false }))))
      await openChat()
      await screen.findByText('Hello Asha')
      expect(asked).not.toHaveBeenCalled()
    })

    it('keeps the Plan tab on a cancelled match, next to the closed chat', async () => {
      serveChat(detail({ status: 'CANCELLED' }))
      servePlanList(true)
      const user = userEvent.setup()
      await openChat()
      expect(await screen.findByText('This chat is closed.')).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Plan' }))
      expect(await screen.findByText(/read-only because the match ended/)).toBeInTheDocument()
    })
  })

  describe('chat closed to messages', () => {
    it('does not load messages or show the box once the match is cancelled', async () => {
      const asked = serveChat(detail({ status: 'CANCELLED' }))
      await openChat()
      expect(await screen.findByText('This chat is closed.')).toBeInTheDocument()
      expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
      expect(asked.messageUrls).toHaveLength(0)
    })
  })

  it('shows an error with Try again when the request cannot be loaded for a server reason', async () => {
    server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json({ statusCode: 500, message: 'Something broke' }, { status: 500 })))
    renderApp('/chat/r1')
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke')
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it.each([404, 403])('on a %i when opening (blocked, deleted or not yours) says the chat is no longer available, with no Try again', async (status) => {
    server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json({ statusCode: status, message: 'Request not found' }, { status })))
    renderApp('/chat/r1')
    expect(await screen.findByRole('alert')).toHaveTextContent('This chat is no longer available.')
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: /chats/i })).toHaveAttribute('href', '/requests')
  })

  describe('open chat when the request disappears for this person (the other one blocked them)', () => {
    it.each([404, 403])('closes the chat on a live update answered with %i: no box, no share control, no old messages', async (status) => {
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json({ statusCode: status, message: 'Request not found' }, { status })))
      await serverSends('request-updated', { requestId: 'r1', status: 'CANCELLED' })
      expect(await screen.findByText('This chat is closed.')).toBeInTheDocument()
      expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
      expect(screen.queryByRole('checkbox', { name: 'Share my phone number' })).not.toBeInTheDocument()
      expect(screen.queryByText('Hello Asha')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: /^Meera Nair/ })).toBeInTheDocument()
    })

    it('closes the chat the same way after a reconnect', async () => {
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json({ statusCode: 404, message: 'Request not found' }, { status: 404 })))
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      expect(await screen.findByText('This chat is closed.')).toBeInTheDocument()
    })

    it('keeps the chat on screen when the reload fails for a network or server reason', async () => {
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      const answered = vi.fn()
      server.use(http.get(`${API}/requests/r1`, () => (answered(), new HttpResponse(null, { status: 503 }))))
      await serverSends('request-updated', { requestId: 'r1', status: 'ACCEPTED' })
      await vi.waitFor(() => expect(answered).toHaveBeenCalledTimes(1))
      await act(async () => {}) // let the failed reload settle
      expect(screen.getByLabelText('Message')).toBeInTheDocument()
      expect(screen.queryByText('This chat is closed.')).not.toBeInTheDocument()
    })

    it('does not crash or change the screen when the first load was a 404 and a reconnect reload is a 404 too', async () => {
      server.use(http.get(`${API}/requests/r1`, () => HttpResponse.json({ statusCode: 404, message: 'Request not found' }, { status: 404 })))
      renderApp('/chat/r1')
      expect(await screen.findByText('This chat is no longer available.')).toBeInTheDocument()
      const socket = await connectedSocket()
      await act(async () => socket.serverConnects())
      await act(async () => socket.connectionDrops())
      await act(async () => socket.serverConnects())
      await act(async () => {})
      expect(screen.getByText('This chat is no longer available.')).toBeInTheDocument()
    })

    it('does not crash when the first load failed with a 500 and a live update then answers 404: Try again stays', async () => {
      const calls = vi.fn()
      server.use(http.get(`${API}/requests/r1`, () => (calls(), calls.mock.calls.length === 1 ? HttpResponse.json({ statusCode: 500, message: 'Something broke' }, { status: 500 }) : HttpResponse.json({ statusCode: 404, message: 'Request not found' }, { status: 404 }))))
      renderApp('/chat/r1')
      expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument()
      await serverSends('request-updated', { requestId: 'r1', status: 'CANCELLED' })
      await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(2))
      await act(async () => {})
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent('Something broke')
    })
  })

  it('shows an error when the messages cannot be loaded', async () => {
    serveChat()
    server.use(http.get(`${API}/requests/r1/messages`, () => HttpResponse.json({ statusCode: 403, message: 'Chat is not open' }, { status: 403 })))
    await openChat()
    expect(await screen.findByRole('alert')).toHaveTextContent('Chat is not open')
  })

  describe('phone sharing', () => {
    it('explains who sees the number and turns sharing on and off', async () => {
      serveChat()
      const bodies: unknown[] = []
      server.use(http.post(`${API}/requests/r1/share-phone`, async ({ request }) => (bodies.push(await request.json()), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      await openChat()
      const toggle = await screen.findByRole('checkbox', { name: 'Share my phone number' })
      expect(toggle).not.toBeChecked()
      expect(screen.getByText(/only meera nair can see it.*turn this off at any time/i)).toBeInTheDocument()
      await user.click(toggle)
      await vi.waitFor(() => expect(toggle).toBeChecked())
      await user.click(toggle)
      await vi.waitFor(() => expect(toggle).not.toBeChecked())
      expect(bodies).toEqual([{ share: true }, { share: false }])
    })

    it('shows the toggle on when I already share, and keeps it off with a message when the call fails', async () => {
      serveChat(detail({ phoneSharedByMe: true }))
      server.use(http.post(`${API}/requests/r1/share-phone`, () => HttpResponse.json({ statusCode: 409, message: 'Chat is closed' }, { status: 409 })))
      const user = userEvent.setup()
      await openChat()
      const toggle = await screen.findByRole('checkbox', { name: 'Share my phone number' })
      expect(toggle).toBeChecked()
      await user.click(toggle)
      expect(await screen.findByRole('alert')).toHaveTextContent('Chat is closed')
      expect(toggle).toBeChecked()
    })

    it("shows the other person's number as a tel: link with a Copy button when they shared it", async () => {
      serveChat(detail({ phoneSharedByOther: true, otherPhone: '+919812345678' }))
      const user = userEvent.setup()
      await openChat()
      expect(await screen.findByRole('link', { name: '+919812345678' })).toHaveAttribute('href', 'tel:+919812345678')
      await user.click(screen.getByRole('button', { name: 'Copy number' }))
      expect(await navigator.clipboard.readText()).toBe('+919812345678')
      expect(await screen.findByText('Copied')).toBeInTheDocument()
    })

    it("links to the other person's Instagram profile, in a new tab, when their handle is sent", async () => {
      serveChat(detail({ otherInstagram: 'meera.travels' }))
      await openChat()
      const link = await screen.findByRole('link', { name: '@meera.travels' })
      expect(link).toHaveAttribute('href', 'https://www.instagram.com/meera.travels/')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.getByText(/meera nair's instagram/i)).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Contact details' })).toContainElement(link)
    })

    it('shows no Instagram line when there is no handle', async () => {
      serveChat()
      await openChat()
      await screen.findByText('Meera Nair has not shared their number.')
      expect(screen.queryByText(/instagram/i)).not.toBeInTheDocument()
    })

    it('says the other person has not shared their number when otherPhone is empty', async () => {
      serveChat()
      await openChat()
      expect(await screen.findByText('Meera Nair has not shared their number.')).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /\+91/ })).not.toBeInTheDocument()
    })
  })

  describe('post-trip rating', () => {
    const rateButton = () => screen.findByRole('button', { name: 'Rate' })

    it('shows the other person\'s average rating under the name in the header, and nothing without one', async () => {
      serveChat(detail({ otherUser: { ...requestItem('r1').otherUser, rating: { average: 4.6, count: 5 } } }))
      await openChat()
      expect(await screen.findByText('4.6 stars from 5 reviews')).toBeInTheDocument()
    })

    it('has no rating text and no banner for a normal chat', async () => {
      serveChat(detail({ otherUser: { ...requestItem('r1').otherUser, rating: null }, canReview: false, myReviewStars: null }))
      await openChat()
      await screen.findByText('Hello Asha')
      expect(screen.queryByText(/stars from/)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Rate' })).not.toBeInTheDocument()
    })

    it('invites to rate when canReview, and not once the match is cancelled', async () => {
      serveChat(detail({ canReview: true, myReviewStars: null }))
      await openChat()
      expect(await screen.findByText('How was your trip with Meera Nair?')).toBeInTheDocument()
      expect(await rateButton()).toBeInTheDocument()
    })

    it('shows no banner for a closed chat even if canReview is set', async () => {
      serveChat(detail({ status: 'CANCELLED', canReview: true }))
      await openChat()
      await screen.findByText('This chat is closed.')
      expect(screen.queryByRole('button', { name: 'Rate' })).not.toBeInTheDocument()
    })

    it('Rate opens the dialog; sending closes it, thanks the person, and removes the Rate button', async () => {
      serveChat(detail({ canReview: true, myReviewStars: null }))
      let body: unknown
      server.use(http.post(`${API}/requests/r1/review`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ stars: 5 }, { status: 201 }))))
      const user = userEvent.setup()
      await openChat()
      await user.click(await rateButton())
      const dialog = await screen.findByRole('dialog', { name: /rate your trip with meera nair/i })
      await user.click(within(dialog).getByRole('radio', { name: '5 stars – Great' }))
      await user.click(within(dialog).getByRole('button', { name: 'Send rating' }))
      const thanks = await screen.findByText('Thanks, your rating is saved.')
      expect(thanks).toHaveAttribute('role', 'status')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Rate' })).not.toBeInTheDocument()
      expect(thanks).toHaveFocus()
      expect(body).toEqual({ stars: 5 })
    })
  })

  describe('safety tip', () => {
    const tip = 'Meet in public places, tell family your plans, never share money or OTPs.'

    it('shows once per chat: gone after Close, also after coming back', async () => {
      serveChat()
      const user = userEvent.setup()
      const { unmount } = renderApp('/chat/r1')
      expect(await screen.findByText(tip)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Close tip' }))
      expect(screen.queryByText(tip)).not.toBeInTheDocument()
      unmount()
      renderApp('/chat/r1')
      await screen.findByLabelText('Message')
      expect(screen.queryByText(tip)).not.toBeInTheDocument()
    })

    it('stays hidden when it was already dismissed for this chat', async () => {
      localStorage.setItem('saathi.safetyTipSeen.r1', 'yes')
      serveChat()
      await openChat()
      await screen.findByLabelText('Message')
      expect(screen.queryByText(tip)).not.toBeInTheDocument()
    })
  })

  describe('menu', () => {
    async function pick(user: ReturnType<typeof userEvent.setup>, item: string) {
      await openChat()
      await user.click(await screen.findByRole('button', { name: 'More' }))
      await user.click(screen.getByRole('button', { name: item }))
    }

    it('Cancel trip plan asks first, cancels the request, then goes back to /requests', async () => {
      serveChat()
      const cancelled = vi.fn()
      server.use(
        http.post(`${API}/requests/r1/cancel`, () => (cancelled(), new HttpResponse(null, { status: 204 }))),
        http.get(`${API}/requests`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      await pick(user, 'Cancel trip plan')
      const dialog = await dialogOf(/cancel this trip plan/i)
      expect(cancelled).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, cancel plan' }))
      expect(await screen.findByRole('heading', { name: 'Chats' })).toBeInTheDocument()
      expect(cancelled).toHaveBeenCalledTimes(1)
    })

    it('Cancel trip plan shows the server message when the request changed meanwhile', async () => {
      serveChat()
      server.use(http.post(`${API}/requests/r1/cancel`, () => HttpResponse.json({ statusCode: 409, message: 'This request has changed' }, { status: 409 })))
      const user = userEvent.setup()
      await pick(user, 'Cancel trip plan')
      const dialog = await dialogOf(/cancel this trip plan/i)
      await user.click(within(dialog).getByRole('button', { name: 'Yes, cancel plan' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('This request has changed')
    })

    it('Block asks first, posts the user id, then goes back to /requests', async () => {
      serveChat()
      let body: unknown
      server.use(
        http.post(`${API}/blocks`, async ({ request }) => ((body = await request.json()), new HttpResponse(null, { status: 204 }))),
        http.get(`${API}/requests`, () => HttpResponse.json([])),
      )
      const user = userEvent.setup()
      await pick(user, 'Block')
      const dialog = await dialogOf(/block meera nair/i)
      expect(body).toBeUndefined()
      await user.click(within(dialog).getByRole('button', { name: 'Yes, block' }))
      expect(await screen.findByRole('heading', { name: 'Chats' })).toBeInTheDocument()
      expect(body).toEqual({ userId: 'o1' })
    })

    it('Block stays on the chat and shows the message when it fails', async () => {
      serveChat()
      server.use(http.post(`${API}/blocks`, () => HttpResponse.json({ statusCode: 500, message: 'Could not block' }, { status: 500 })))
      const user = userEvent.setup()
      await pick(user, 'Block')
      const dialog = await dialogOf(/block meera nair/i)
      await user.click(within(dialog).getByRole('button', { name: 'Yes, block' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not block')
      expect(screen.getByRole('heading', { name: /^Meera Nair/ })).toBeInTheDocument()
    })

    describe('Share trip on WhatsApp', () => {
      const shareItem = (over: Record<string, unknown>) => serveChat(detail(over))

      it('is in the menu of an accepted match whose trip has not ended, and shares that trip', async () => {
        shareItem({})
        let shared = 0
        server.use(http.post(`${API}/trips/t1/share`, () => (shared++, HttpResponse.json({ token: 'AbCdEfGhIjKlMnOpQrStUv' }))))
        opened.mockClear()
        const user = userEvent.setup()
        await pick(user, 'Share trip on WhatsApp')
        await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce())
        expect(shared).toBe(1)
        expect(opened.mock.calls[0][0]).toContain('https://wa.me/?text=')
        expect(decodeURIComponent(opened.mock.calls[0][0])).toContain('Mere saath chalega koi? Manali')
      })

      it.each([
        ['a cancelled match', { status: 'CANCELLED' }],
        ['a trip that has ended', { trip: { ...requestItem('r1').trip, dateFrom: '2026-01-01', dateTo: '2026-01-05' } }],
      ])('is not in the menu for %s', async (_name, over) => {
        shareItem(over)
        const user = userEvent.setup()
        await openChat()
        await user.click(await screen.findByRole('button', { name: 'More' }))
        expect(screen.getByRole('button', { name: 'Block' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Share trip on WhatsApp' })).not.toBeInTheDocument()
      })

      it('shows the server message and opens nothing when sharing fails', async () => {
        shareItem({})
        server.use(http.post(`${API}/trips/t1/share`, () => HttpResponse.json({ statusCode: 404, message: 'Trip not found' }, { status: 404 })))
        opened.mockClear()
        const user = userEvent.setup()
        await pick(user, 'Share trip on WhatsApp')
        expect(await screen.findByRole('alert')).toHaveTextContent('Trip not found')
        expect(opened).not.toHaveBeenCalled()
      })
    })

    it('Report opens the same report dialog for this person', async () => {
      serveChat()
      let body: unknown
      server.use(http.post(`${API}/reports`, async ({ request }) => ((body = await request.json()), new HttpResponse(null, { status: 201 }))))
      const user = userEvent.setup()
      await pick(user, 'Report')
      const dialog = await dialogOf(/report meera nair/i)
      await user.selectOptions(within(dialog).getByLabelText('Reason'), 'SAFETY')
      await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
      await within(dialog).findByRole('status')
      expect(body).toEqual({ reportedUserId: 'o1', reason: 'SAFETY' })
    })
  })
})
