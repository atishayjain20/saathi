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
      'removes your profile (including your interests, habits, prompt answers and Instagram username), photo, selfie, ID image and ID details, phone number and notifications',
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

  it('privacy policy covers trip album photos: what is collected, who sees them, collages and deletion', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'Trip photos you add to the album of a match or a group.',
      'Only the people in that match or group see your album photos',
      'except people you have blocked or who have blocked you',
      'If you leave a group, or your account is banned, your photos are hidden from it.',
      'You can delete your own photos at any time, and report a photo you see.',
      'Collages are made on your phone. Saathi does not publish them and does not keep them; you choose where to save or share them.',
      'Deleting your account deletes your album photos.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy covers live location and SOS: what is collected, who sees it, how long it is kept', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'Your live location (latitude, longitude, accuracy and time), only while you choose to share it. We keep only the latest point, not a history.',
      'only the people you chose see it: the other person in that chat, the current members of that group (except people you have blocked or who have blocked you), or anyone who has your family link',
      'The family link page shows your first name and location only.',
      'Sharing ends at the time you chose, when you tap Stop, when the match ends, when you leave or are removed from the group, when the group ends, or when your account is banned or deleted. If you block your match, sharing with them ends. If you block (or are blocked by) someone in a group, your share continues for the rest of the group, but that person stops seeing it.',
      'Your emergency contacts are saved only on your phone.',
      'your phone puts your location into a message in your SMS or WhatsApp app, and you choose whether to send it. We do not receive your contacts or your SOS message.',
      'tiles from the OpenStreetMap Foundation, which receives the viewer\'s IP address and the map area shown',
      "'Open in Google Maps' opens Google Maps.",
      'Your live location is hidden from others at once when sharing ends, and deleted shortly after. Backups are kept for up to 7 days.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy covers shared trip links: who can see what, what is never shown, and how a link stops', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'If you, or a traveller you matched with, share your trip with a link (for example on WhatsApp), anyone with the link can see that trip with your photo, name, age, gender, home city, languages, bio, travel style, interests, habits, prompt answers and trip note, without logging in.',
      'Your phone number and Instagram username are never shown.',
      'The link stops working when the trip closes or ends, when the match ends, or when you tap Stop shared links in My trips.',
      'Saathi cannot remove screenshots or copies people have already made.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('terms say SOS and live location do not replace the emergency services', async () => {
    renderApp('/terms')
    const main = await screen.findByRole('main')
    expect(main).toHaveTextContent('SOS and live location help you contact people you trust. Saathi does not watch them, does not contact the police or emergency services for you, and cannot promise that a message or location arrives. In an emergency, call 112.')
  })

  it('privacy policy covers push notifications: what is stored, who delivers them, what they show, how to stop', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'If you turn on notifications, we store a push address for that browser or device',
      'Google Firebase Cloud Messaging',
      "your browser's push service",
      "the other person's first name, or the group's destination and the sender's first name, but never message text, phone numbers or Instagram usernames",
      'You can turn them off in Settings',
      'deleted when you turn them off, log out on that device, or delete your account',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy covers the profile details and the Instagram username: collected, shown only to matches, removable, not in groups', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'a short bio, and if you add them, your travel style, interests, sleep habit, whether you smoke or drink, your answers to profile prompts and your Instagram username.',
      'languages, bio, travel style, interests, habits, prompt answers, whether you have linked Instagram, and trips',
      'Your Instagram username is shown only to people you have matched with, in that chat, while the match is active. Your card shows only that you linked Instagram. You can remove the username from your profile at any time; people who already saw it may have noted it. It is not shown in group chats.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })

  it('privacy policy covers the selfie: collected for ID checks, admins only through expiring logged links, kept while active, deleted with the account, no face matching', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'A selfie you take live with your front camera when you verify your ID, and the hand pose we asked for.',
      'Our admins use the selfie to check that the person who sent the ID is the person in the ID photo and your profile.',
      'Only our admins can see your ID image, ID number and selfie. They see the images through links that stop working after 60 seconds, and every view is written to a log.',
      'Your ID image and selfie are kept while your account is active and are deleted when you delete your account.',
      'We do not use software to match faces. A person looks at the selfie.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
    expect(main).not.toHaveTextContent(/similarity|face template|score/i)
  })

  it('privacy policy says who sees what: phone only when shared, ID image only admins', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    expect(main).toHaveTextContent(/only our admins can see your id image, id number and selfie/i)
    expect(main).toHaveTextContent(/phone number is shown to another person only when you choose to share it/i)
  })
})

describe('Privacy policy: train ticket', () => {
  it('says what is kept from a ticket, that the PNR is never stored, who sees the train and the coach, and when it is deleted', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    for (const text of [
      'its train number, train name, journey date and your coach. You type the 10-digit PNR once; we send it to RailRadar, our railway data provider, to read these details, and we never store the PNR.',
      'Travellers going on the same train on the same date see the train number and name on your trip. Your coach is shown only to a match on the same train, in that chat, never in groups. The PNR is never shown to anyone.',
      'Your train details stay on that trip until you remove the ticket from it or delete your account, and then they are deleted.',
    ]) {
      expect(main).toHaveTextContent(text)
    }
  })
})

describe('Privacy policy: browsing without logging in', () => {
  it('says what a visitor who is not logged in can see of an open trip, and that gendered trips stay hidden', async () => {
    renderApp('/privacy')
    const main = await screen.findByRole('main')
    expect(main).toHaveTextContent(
      'If your trip is open to everyone, anyone, including visitors who are not logged in, can see its destination, dates and travel mode with your first name and age, but not your photo or other profile details. Women-only and Men-only trips are shown only to logged-in members they match.',
    )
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
      "the other person's first name, or the group's destination and the sender's first name, but never message text, phone numbers or Instagram usernames",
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
