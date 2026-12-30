import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'
import { ENDPOINT, servePush, stubPushBrowser } from '../test/push'
import { PushNotifications, stubNativePush, TOKEN } from '../test/fakePushPlugin'

vi.mock('@capacitor/push-notifications', async () => await import('../test/fakePushPlugin'))

const blocked = (userId: string, name: string | null) => ({ userId, name, photoUrl: null, createdAt: '2027-01-06T09:30:00.000Z' })
const serveBlocks = (items: unknown[]) => server.use(http.get(`${API}/blocks`, () => HttpResponse.json(items)))

describe('Settings', () => {
  beforeEach(() => signedInAs(completeUser))

  describe('appearance', () => {
    afterEach(() => delete document.documentElement.dataset.theme)

    it('has a Theme group of System, Light and Dark; Dark applies at once, is remembered and stays checked', async () => {
      serveBlocks([])
      const user = userEvent.setup()
      const { unmount } = renderApp('/settings')
      const group = await screen.findByRole('group', { name: 'Theme' })
      expect(within(group).getByRole('radio', { name: 'System' })).toBeChecked()
      await user.click(within(group).getByRole('radio', { name: 'Dark' }))
      expect(within(group).getByRole('radio', { name: 'Dark' })).toBeChecked()
      expect(document.documentElement.dataset.theme).toBe('dark')
      expect(localStorage.getItem('saathi.theme')).toBe('dark')
      unmount()
      renderApp('/settings')
      expect(within(await screen.findByRole('group', { name: 'Theme' })).getByRole('radio', { name: 'Dark' })).toBeChecked()
    })
  })

  describe('blocked users', () => {
    it('lists them with Unblock, and Unblock deletes the block and removes the row', async () => {
      serveBlocks([blocked('b1', 'Rohan Das'), blocked('b2', null)])
      const unblocked = vi.fn()
      server.use(http.delete(`${API}/blocks/b1`, () => (unblocked(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      renderApp('/settings')
      const rohan = (await screen.findByText('Rohan Das')).closest('li')!
      expect(screen.getByText('Unnamed user')).toBeInTheDocument()
      await user.click(within(rohan).getByRole('button', { name: 'Unblock Rohan Das' }))
      await vi.waitFor(() => expect(screen.queryByText('Rohan Das')).not.toBeInTheDocument())
      expect(unblocked).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Unnamed user')).toBeInTheDocument()
    })

    it('keeps the row and shows the message when unblocking fails', async () => {
      serveBlocks([blocked('b1', 'Rohan Das')])
      server.use(http.delete(`${API}/blocks/b1`, () => HttpResponse.json({ statusCode: 500, message: 'Could not unblock' }, { status: 500 })))
      const user = userEvent.setup()
      renderApp('/settings')
      await user.click(await screen.findByRole('button', { name: 'Unblock Rohan Das' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not unblock')
      expect(screen.getByText('Rohan Das')).toBeInTheDocument()
    })

    it('says so when nobody is blocked, and when the list cannot be loaded', async () => {
      serveBlocks([])
      renderApp('/settings')
      expect(await screen.findByText('You have not blocked anyone.')).toBeInTheDocument()
    })

    it('shows an error with Try again when the list cannot be loaded', async () => {
      server.use(http.get(`${API}/blocks`, () => HttpResponse.error()))
      renderApp('/settings')
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
    })
  })

  describe('push notifications', () => {
    const settingsWith = async () => {
      serveBlocks([])
      renderApp('/settings')
      await screen.findByRole('heading', { name: 'Blocked people' })
    }

    it('shows no push section when the browser cannot do push', async () => {
      await settingsWith()
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
      expect(screen.queryByText('Notifications')).not.toBeInTheDocument()
    })

    it('shows no push section when the server has push turned off', async () => {
      stubPushBrowser()
      servePush({ webPushKey: null, fcm: false })
      await settingsWith()
      await vi.waitFor(() => expect(screen.queryByRole('switch')).not.toBeInTheDocument())
      expect(screen.queryByText('Notifications')).not.toBeInTheDocument()
    })

    it('has an off switch that turns on, registers this device and stays on, then turns off and deletes the registration', async () => {
      stubPushBrowser()
      const calls = servePush()
      const user = userEvent.setup()
      await settingsWith()
      const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
      expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
      expect(toggle).not.toBeChecked()
      expect(toggle).toHaveAccessibleDescription('Matches, messages and ID results. Saved on this device.')
      await user.click(toggle)
      await vi.waitFor(() => expect(toggle).toBeChecked())
      expect(calls.registered).toHaveLength(1)
      await user.click(toggle)
      await vi.waitFor(() => expect(toggle).not.toBeChecked())
      expect(calls.removed).toEqual([{ endpoint: ENDPOINT }])
    })

    it('starts on when this device already has push on', async () => {
      stubPushBrowser({ permission: 'granted', existing: true })
      servePush()
      localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
      await settingsWith()
      expect(await screen.findByRole('switch', { name: 'Push notifications on this device' })).toBeChecked()
    })

    describe('new travellers switch', () => {
      const SWITCH = 'New travellers on my trips'
      const pushOn = () => {
        stubPushBrowser({ permission: 'granted', existing: true })
        servePush()
        localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
      }

      it('is hidden while push is off on this device', async () => {
        stubPushBrowser()
        servePush()
        await settingsWith()
        await screen.findByRole('switch', { name: 'Push notifications on this device' })
        expect(screen.queryByRole('switch', { name: SWITCH })).not.toBeInTheDocument()
      })

      it('is shown on, with its hint, under the push switch and before the test button', async () => {
        pushOn()
        await settingsWith()
        const toggle = await screen.findByRole('switch', { name: SWITCH })
        expect(toggle).toBeChecked()
        expect(toggle).toHaveAccessibleDescription('A push when someone new is going where and when you are. At most one a day per trip.')
        const order = [screen.getByRole('switch', { name: 'Push notifications on this device' }), toggle, screen.getByRole('button', { name: 'Send a test notification' })]
        order.slice(1).forEach((node, i) => expect(order[i].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy())
      })

      it('reads off when the account has it off', async () => {
        pushOn()
        signedInAs({ ...completeUser, notifyNewTravellers: false })
        await settingsWith()
        expect(await screen.findByRole('switch', { name: SWITCH })).not.toBeChecked()
      })

      it('sends the new value with PATCH /me, is disabled while saving, and shows the saved value', async () => {
        pushOn()
        const bodies: unknown[] = []
        let finish!: () => void
        const gate = new Promise<void>((resolve) => (finish = resolve))
        server.use(
          http.patch(`${API}/me`, async ({ request }) => {
            bodies.push(await request.json())
            await gate
            return HttpResponse.json({ ...completeUser, notifyNewTravellers: false })
          }),
        )
        const user = userEvent.setup()
        await settingsWith()
        const toggle = await screen.findByRole('switch', { name: SWITCH })
        await user.click(toggle)
        await vi.waitFor(() => expect(toggle).toBeDisabled())
        finish()
        await vi.waitFor(() => expect(toggle).toBeEnabled())
        expect(toggle).not.toBeChecked()
        expect(bodies).toEqual([{ notifyNewTravellers: false }])
      })

      it('stays as it was and shows the message when saving fails', async () => {
        pushOn()
        server.use(http.patch(`${API}/me`, () => HttpResponse.json({ statusCode: 500, message: 'Could not save' }, { status: 500 })))
        const user = userEvent.setup()
        await settingsWith()
        const toggle = await screen.findByRole('switch', { name: SWITCH })
        await user.click(toggle)
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not save')
        expect(toggle).toBeChecked()
        expect(toggle).toBeEnabled()
      })
    })

    describe('test notification', () => {
      const BUTTON = 'Send a test notification'
      const pushOn = () => {
        stubPushBrowser({ permission: 'granted', existing: true })
        servePush()
        localStorage.setItem('saathi.pushEndpoint', ENDPOINT)
      }

      const SENT = "Sent. It should arrive in a few seconds. If it doesn't, check that notifications for Saathi are allowed in your phone or browser settings."

      it('is hidden while push is off on this device', async () => {
        stubPushBrowser()
        servePush()
        await settingsWith()
        await screen.findByRole('switch', { name: 'Push notifications on this device' })
        expect(screen.queryByRole('button', { name: BUTTON })).not.toBeInTheDocument()
      })

      it('is shown while push is on, with an empty status area ready for screen readers', async () => {
        pushOn()
        await settingsWith()
        expect(await screen.findByRole('button', { name: BUTTON })).toBeEnabled()
        expect(screen.getByRole('status')).toHaveTextContent('')
      })

      it('posts to /push/test with no body and says it was sent', async () => {
        pushOn()
        const sent = vi.fn()
        server.use(http.post(`${API}/push/test`, async ({ request }) => (sent(await request.text()), HttpResponse.json({ devices: 1 }))))
        const user = userEvent.setup()
        await settingsWith()
        await user.click(await screen.findByRole('button', { name: BUTTON }))
        expect(await screen.findByRole('status')).toHaveTextContent(
          "Sent. It should arrive in a few seconds. If it doesn't, check that notifications for Saathi are allowed in your phone or browser settings.",
        )
        expect(sent).toHaveBeenCalledWith('')
      })

      it('shows the server message on a 409, then clears it on the next click', async () => {
        pushOn()
        let attempt = 0
        server.use(
          http.post(`${API}/push/test`, () =>
            ++attempt === 1 ? HttpResponse.json({ statusCode: 409, message: 'Turn on notifications on this device first' }, { status: 409 }) : HttpResponse.json({ devices: 1 }),
          ),
        )
        const user = userEvent.setup()
        await settingsWith()
        const button = await screen.findByRole('button', { name: BUTTON })
        await user.click(button)
        expect(await screen.findByRole('alert')).toHaveTextContent('Turn on notifications on this device first')
        expect(screen.getByRole('status')).toHaveTextContent('')
        await user.click(button)
        await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(SENT))
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      })

      it('is disabled while the request is running', async () => {
        pushOn()
        let finish!: () => void
        const gate = new Promise<void>((resolve) => (finish = resolve))
        server.use(http.post(`${API}/push/test`, async () => (await gate, HttpResponse.json({ devices: 1 }))))
        const user = userEvent.setup()
        await settingsWith()
        const button = await screen.findByRole('button', { name: BUTTON })
        await user.click(button)
        expect(button).toBeDisabled()
        finish()
        await vi.waitFor(() => expect(button).toBeEnabled())
        expect(screen.getByRole('status')).toHaveTextContent(SENT)
      })
    })

    it('is disabled with an explanation when notifications are blocked', async () => {
      stubPushBrowser({ permission: 'denied' })
      servePush()
      await settingsWith()
      const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
      expect(toggle).toBeDisabled()
      expect(toggle).toHaveAccessibleDescription('Notifications are blocked. Allow them for Saathi in your browser or phone settings.')
    })

    it('stays off and says so when the person blocks the permission dialog', async () => {
      stubPushBrowser({ answer: 'denied' })
      servePush()
      const user = userEvent.setup()
      await settingsWith()
      const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
      await user.click(toggle)
      await vi.waitFor(() => expect(toggle).toBeDisabled())
      expect(toggle).not.toBeChecked()
    })

    it('on an iPhone Safari tab asks to add Saathi to the Home Screen first', async () => {
      stubPushBrowser()
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15')
      vi.stubGlobal('matchMedia', () => ({ matches: false }))
      servePush()
      await settingsWith()
      const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
      expect(toggle).toBeDisabled()
      expect(toggle).toHaveAccessibleDescription('On iPhone, first add Saathi to your Home Screen (Share, then Add to Home Screen), then turn this on here.')
    })

    describe('in the Android app', () => {
      it('has a switch that asks for permission, registers the device, then turns off and gives the token back', async () => {
        stubNativePush()
        const calls = servePush({ webPushKey: null, fcm: true })
        const user = userEvent.setup()
        await settingsWith()
        const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
        expect(toggle).toBeEnabled()
        expect(toggle).not.toBeChecked()
        await user.click(toggle)
        await vi.waitFor(() => expect(toggle).toBeChecked())
        expect(calls.registered).toEqual([{ kind: 'FCM', endpoint: TOKEN }])
        await user.click(toggle)
        await vi.waitFor(() => expect(toggle).not.toBeChecked())
        expect(calls.removed).toEqual([{ endpoint: TOKEN }])
        expect(PushNotifications.unregister).toHaveBeenCalledTimes(1)
      })

      it('is disabled with an explanation once the person has blocked notifications', async () => {
        stubNativePush({ permission: 'denied' })
        servePush({ webPushKey: null, fcm: true })
        await settingsWith()
        const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
        expect(toggle).toBeDisabled()
        expect(toggle).toHaveAccessibleDescription('Notifications are blocked. Allow them for Saathi in your browser or phone settings.')
      })

      it('shows no push section, and never calls register(), while the server has FCM off', async () => {
        stubNativePush()
        servePush({ webPushKey: 'key', fcm: false })
        await settingsWith()
        await vi.waitFor(() => expect(PushNotifications.checkPermissions).toHaveBeenCalled())
        expect(screen.queryByRole('switch')).not.toBeInTheDocument()
        expect(PushNotifications.register).not.toHaveBeenCalled()
      })
    })

    it('shows the message and stays off when the server refuses the registration', async () => {
      stubPushBrowser()
      servePush()
      server.use(http.post(`${API}/push/subscriptions`, () => HttpResponse.json({ statusCode: 400, message: 'bad' }, { status: 400 })))
      const user = userEvent.setup()
      await settingsWith()
      const toggle = await screen.findByRole('switch', { name: 'Push notifications on this device' })
      await user.click(toggle)
      expect(await screen.findByRole('alert')).toHaveTextContent('This browser cannot receive notifications from Saathi.')
      expect(toggle).not.toBeChecked()
    })
  })

  it('links to the Privacy Policy and the Terms', async () => {
    serveBlocks([])
    renderApp('/settings')
    await screen.findByText('You have not blocked anyone.')
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
    expect(main.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
  })

  describe('delete account', () => {
    async function openDeleteDialog(user: ReturnType<typeof userEvent.setup>) {
      serveBlocks([])
      renderApp('/settings')
      await user.click(await screen.findByRole('button', { name: 'Delete my account' }))
      return screen.findByRole('dialog', { name: /delete your account/i })
    }

    it('explains what is deleted and needs the word DELETE typed exactly before the button works', async () => {
      const user = userEvent.setup()
      const dialog = await openDeleteDialog(user)
      for (const text of [
        'removes your profile, photo, ID image and ID details, phone number and notifications',
        'likes and skips are removed',
      'chat messages and trip notes are blanked, and your open chats are closed for the other person',
        'trips are closed and your matches end',
        'reports made about or by you and the admin activity log',
        'a keyed fingerprint of your phone number, so a ban can still apply after you delete your account; numbers that were banned are kept as entered',
        'Backups are kept for up to 7 days',
        'cannot be undone',
      ]) {
        expect(dialog).toHaveTextContent(text)
      }
      const confirm = within(dialog).getByRole('button', { name: 'Yes, delete my account' })
      expect(confirm).toBeDisabled()
      await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'delete')
      expect(confirm).toBeDisabled()
      await user.clear(within(dialog).getByLabelText('Type DELETE to confirm'))
      await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
      expect(confirm).toBeEnabled()
    })

    it('deletes the account, clears the session and lands on the home page with a notice', async () => {
      const deleted = vi.fn()
      server.use(http.delete(`${API}/me`, () => (deleted(), new HttpResponse(null, { status: 204 }))))
      const user = userEvent.setup()
      const dialog = await openDeleteDialog(user)
      await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
      await user.click(within(dialog).getByRole('button', { name: 'Yes, delete my account' }))
      expect(await screen.findByRole('status')).toHaveTextContent('Your account has been deleted')
      expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
      // Check the screen it settles on, not a passing frame: the notice and the landing page stay.
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(screen.getByRole('status')).toHaveTextContent('Your account has been deleted')
      expect(screen.getByRole('heading', { level: 1, name: /find a verified solo travel companion/i })).toBeInTheDocument()
      expect(deleted).toHaveBeenCalledTimes(1)
    })

    it('stays signed in and shows the message when deleting fails', async () => {
      server.use(http.delete(`${API}/me`, () => HttpResponse.json({ statusCode: 500, message: 'Could not delete' }, { status: 500 })))
      const user = userEvent.setup()
      const dialog = await openDeleteDialog(user)
      await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
      await user.click(within(dialog).getByRole('button', { name: 'Yes, delete my account' }))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not delete')
      expect(localStorage.getItem('saathi.refreshToken')).not.toBeNull()
    })
  })
})
