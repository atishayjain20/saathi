import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { acceptRequest, createVerifiedUser, dayFromNow, fillRoute, newName, openPage, postTrip, sendRequest } from '../helpers/app'

// BR-12: after a block neither side sees the other's trips, and the open chat closes.
// Each test has its own route, so the two do not see each other's trips.
type Route = { from: string; to: string; dateFrom: string; dateTo: string }
const searchRoute: Route = { from: 'Pune', to: 'Mahabaleshwar', dateFrom: dayFromNow(70), dateTo: dayFromNow(72) }
const chatRoute: Route = { from: 'Nashik', to: 'Jodhpur', dateFrom: dayFromNow(74), dateTo: dayFromNow(76) }

// Two verified users, each with a trip on the same route, and an accepted request (open chat) between them.
async function acceptedChat(admin: Page, route: Route) {
  const blocker = await createVerifiedUser(admin, { name: newName('Bela'), gender: 'FEMALE' })
  const blocked = await createVerifiedUser(admin, { name: newName('Kabir'), gender: 'MALE' })
  const blockedTrip = await postTrip(blocked, { ...route, lookingFor: 'ANY' })
  await postTrip(blocker, { ...route, lookingFor: 'ANY' })
  const request = await sendRequest(blocker, blockedTrip.id)
  await acceptRequest(blocked, request.id)
  return { blocker, blocked, request }
}

async function blockFromChat(page: Page, requestId: string) {
  await page.goto(`/chat/${requestId}`)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Block' }).click()
  await page.getByRole('button', { name: 'Yes, block' }).click()
  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible()
}

async function searchFor(page: Page, owner: { name: string }, route: Route) {
  await page.goto('/search')
  await fillRoute(page, route)
  await page.getByRole('button', { name: 'Search' }).click()
  return page.getByRole('region', { name: 'Search results' }).getByRole('article', { name: owner.name, exact: true })
}

test('blocking removes both trips from search for both people', async ({ admin, browser }) => {
  const { blocker, blocked, request } = await acceptedChat(admin, searchRoute)
  const blockerPage = await openPage(browser, blocker)
  const blockedPage = await openPage(browser, blocked)

  // Before the block the blocker finds the trip.
  await expect(await searchFor(blockerPage, blocked, searchRoute)).toBeVisible()

  await blockFromChat(blockerPage, request.id)

  // Blocker no longer finds the blocked user's trip, and the blocked user no longer finds the blocker's trip.
  await searchFor(blockerPage, blocked, searchRoute)
  await expect(blockerPage.getByText('No travellers found for this route and these dates yet.')).toBeVisible()
  await searchFor(blockedPage, blocker, searchRoute)
  await expect(blockedPage.getByText('No travellers found for this route and these dates yet.')).toBeVisible()

  // The request is gone from both lists, and the blocker can see who is blocked in Settings.
  await blockerPage.goto('/requests?box=outgoing')
  await expect(blockerPage.getByText('You have not sent any requests yet.')).toBeVisible()
  await blockedPage.goto('/requests?box=incoming')
  await expect(blockedPage.getByText('No incoming requests yet.')).toBeVisible()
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
