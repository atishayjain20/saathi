import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { createVerifiedUser, dayFromNow, matchTrips, newName, openDeckList, openPage, postTrip } from '../helpers/app'

// BR-12: after a block neither side sees the other's trips, and the open chat closes.
// Each test has its own route, so the two do not see each other's trips.
type Route = { from: string; to: string; dateFrom: string; dateTo: string }
const searchRoute: Route = { from: 'Pune', to: 'Mahabaleshwar', dateFrom: dayFromNow(70), dateTo: dayFromNow(72) }
const chatRoute: Route = { from: 'Nashik', to: 'Jodhpur', dateFrom: dayFromNow(74), dateTo: dayFromNow(76) }

// Two verified users, each with two trips on the same route. The first pair of trips is matched (open chat); the second
// pair is not swiped, so it is still in the other person's deck until the block.
async function acceptedChat(admin: Page, route: Route) {
  const blocker = await createVerifiedUser(admin, { name: newName('Bela'), gender: 'FEMALE' })
  const blocked = await createVerifiedUser(admin, { name: newName('Kabir'), gender: 'MALE' })
  const blockedTrip = await postTrip(blocked, { ...route, lookingFor: 'ANY' })
  const blockerTrip = await postTrip(blocker, { ...route, lookingFor: 'ANY' })
  const request = await matchTrips(blocker, blockerTrip.id, blocked, blockedTrip.id)
  const blockerSecondTrip = await postTrip(blocker, { ...route, lookingFor: 'ANY' })
  const blockedSecondTrip = await postTrip(blocked, { ...route, lookingFor: 'ANY' })
  return { blocker, blocked, request, blockerSecondTrip, blockedSecondTrip }
}

async function blockFromChat(page: Page, requestId: string) {
  await page.goto(`/chat/${requestId}`)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Block' }).click()
  await page.getByRole('button', { name: 'Yes, block' }).click()
  await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible()
}

test('blocking removes both people from each other\'s deck', async ({ admin, browser }) => {
  const { blocker, blocked, request, blockerSecondTrip, blockedSecondTrip } = await acceptedChat(admin, searchRoute)
  const blockerPage = await openPage(browser, blocker)
  const blockedPage = await openPage(browser, blocked)

  // The deck heading also holds the Verified badge ("Name Verified"), so headings are matched by a name substring; names are random.
  // Before the block each finds the other in the deck of their second trip.
  const blockerDeck = await openDeckList(blockerPage, blockerSecondTrip.id)
  await expect(blockerDeck.getByRole('heading', { name: blocked.name }).first()).toBeVisible()
  const blockedDeck = await openDeckList(blockedPage, blockedSecondTrip.id)
  await expect(blockedDeck.getByRole('heading', { name: blocker.name }).first()).toBeVisible()

  await blockFromChat(blockerPage, request.id)

  // After it, neither deck has the other person (an empty deck shows the "no more" message).
  await openDeckList(blockerPage, blockerSecondTrip.id)
  await expect(blockerPage.getByText('No more travellers for this trip right now')).toBeVisible()
  await expect(blockerPage.getByRole('heading', { name: blocked.name })).toHaveCount(0)
  await openDeckList(blockedPage, blockedSecondTrip.id)
  await expect(blockedPage.getByText('No more travellers for this trip right now')).toBeVisible()
  await expect(blockedPage.getByRole('heading', { name: blocker.name })).toHaveCount(0)

  // The match is gone from both Chats lists, and the blocker can see who is blocked in Settings.
  await blockerPage.goto('/requests')
  await expect(blockerPage.getByText('No matches yet.')).toBeVisible()
  await blockedPage.goto('/requests')
  await expect(blockedPage.getByText('No matches yet.')).toBeVisible()
  await blockerPage.goto('/settings')
  await expect(blockerPage.getByRole('button', { name: `Unblock ${blocked.name}` })).toBeVisible()
})

test('the blocked user\'s open chat closes without a reload', async ({ admin, browser }) => {
  const { blocker, blocked, request } = await acceptedChat(admin, chatRoute)
  const blockedPage = await openPage(browser, blocked, `/chat/${request.id}`)
  const blockerPage = await openPage(browser, blocker)
  await expect(blockedPage.getByRole('region', { name: 'Conversation' })).toBeVisible()

  await blockFromChat(blockerPage, request.id)

  await expect(blockedPage.getByText('This chat is closed.')).toBeVisible()
  await expect(blockedPage.getByRole('region', { name: 'Conversation' })).toBeHidden()
  await expect(blockedPage.getByLabel('Message', { exact: true })).toBeHidden()
})
