import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { API, renderApp } from '../test/utils'
import { server } from '../test/setup'

describe('Legal pages', () => {
  it.each([
    ['/privacy', 'Privacy Policy', ['masked ID number', 'ID image', 'if an account is banned, we keep a scrambled fingerprint of the ID type, the last 4 characters of the ID number and the date of birth', 'deleted when you delete your account', 'access', 'correction', 'deletion', 'grievance', 'Digital Personal Data Protection Act', '[Grievance officer name and email]', '[Company legal name]']],
    ['/terms', 'Terms of Use', ['18 or older', 'verified', 'block', 'report', '[Company legal name]', '[Governing law and city for disputes]']],
  ])('%s is public, shows a draft note first, and covers what it should', async (path, title, texts) => {
    renderApp(path)
    const heading = await screen.findByRole('heading', { level: 1, name: title })
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('Draft — needs legal review before launch')
    // The draft note comes before the heading's content.
    const note = within(main).getByRole('note')
    expect(note.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const text of texts) expect(main.textContent!.toLowerCase()).toContain(text.toLowerCase())
  })

  it('privacy policy describes exactly what account deletion removes, blanks and keeps', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'removes your profile, photo, ID image and ID details, phone number and notifications',
      'likes and skips are removed',
      'chat messages and trip notes are blanked, and your open chats are closed for the other person',
      'trips are closed and your matches end',
      'reports made about or by you and the admin activity log',
      'we keep the same scrambled fingerprint for 90 days, so that an account banned for something it did before deletion cannot simply sign up again; after 90 days it is no longer used and is erased soon after',
      'a keyed fingerprint of your phone number, so a ban can still apply after you delete your account; numbers that were banned are kept as entered',
      'Backups are kept for up to 7 days',
    ]) {
      expect(main).toHaveTextContent(text)
    }
    expect(main).not.toHaveTextContent(/nightly|one-way/i)
  })

  it('privacy policy covers trip ratings: what is collected, who sees what, comments and deletion', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'Ratings you give after a trip (1 to 5 stars and an optional comment), and ratings others give you.',
      'Other travellers see only your average rating and how many ratings you have, and only once you have 3 or more.',
      'Nobody can see who rated you or what they gave.',
      'A rating counts only after both people have rated each other, or 14 days after the trip ends.',
      'Comments are read only by our team',
      'Comments in ratings you gave, and in ratings about you, are erased. The stars you gave stay in the other person\'s average, without your name.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy covers push notifications: what is stored, who delivers them, what they show, how to stop', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'If you turn on notifications, we store a push address for that browser or device',
      'Google Firebase Cloud Messaging',
      "your browser's push service",
      "the other person's first name, or the group's destination and the sender's first name, but never message text or phone numbers",
      'You can turn them off in Settings',
      'deleted when you turn them off, log out on that device, or delete your account',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy says who sees what: phone only when shared, ID image only admins', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    expect(main).toHaveTextContent(/only our admins can see your id image/i)
    expect(main).toHaveTextContent(/phone number is shown to another person only when you choose to share it/i)
  })
})

describe('Privacy policy: group trips', () => {
  it('covers what is collected, who sees what, phone sharing, notifications and deletion for groups', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'The group trips you host, join or ask to join, and the messages you write in group chats',
      'If a trip is a group trip, travellers who can see it are shown how many people are in the group and how many are women, men or other, but not who they are.',
      'The host sees the profile of everyone who asks to join.',
      "Members of a group see each other's profile and all of the group's messages, including those sent before they joined, while they are in the group.",
      'People who leave or are removed lose access to the group chat.',
      'Phone sharing is not available in group chats.',
      "the other person's first name, or the group's destination and the sender's first name, but never message text or phone numbers",
      'You leave every group. Groups you host end. Your group chat messages are blanked.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })
})

describe('Footer', () => {
  it.each(['/', '/login', '/privacy'])('shows links to Privacy Policy and Terms on %s', async (path) => {
    renderApp(path)
    const footer = await screen.findByRole('contentinfo')
    expect(within(footer).getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
  })

  it('is left off logged-in app pages, whose links live in Settings', async () => {
    localStorage.setItem('saathi.refreshToken', 'x')
    server.use(
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r' })),
      http.get(`${API}/me`, () => HttpResponse.json({ id: 'u1', name: 'Asha Rao', profileComplete: true, verificationStatus: 'NONE', role: 'USER' })),
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [], unreadCount: 0 })),
      http.get(`${API}/trips/mine`, () => HttpResponse.json([])),
    )
    renderApp('/home')
    await screen.findByText(/hi, asha/i)
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument()
  })
})
