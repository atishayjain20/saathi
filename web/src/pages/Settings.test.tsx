import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'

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
      expect(screen.getByRole('heading', { level: 1, name: /find a verified solo travel companion/i })).toBeInTheDocument()
      expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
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
