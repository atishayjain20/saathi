import { expect, test } from '../fixtures'
import { createUser, createVerifiedUser, dayFromNow, fillRoute, newName, openPage, postTrip, submitId } from '../helpers/app'

// BR-5: an unverified user can browse, but cannot send a request. Waiting for the admin does not count as verified.
test('an unverified user cannot send a request, also not while the ID is pending', async ({ admin, browser }) => {
  const route = { from: 'Mumbai', to: 'Lonavala', dateFrom: dayFromNow(60), dateTo: dayFromNow(62) }
  const owner = await createVerifiedUser(admin, { name: newName('Omar'), gender: 'MALE' })
  await postTrip(owner, route)
  const newbie = await createUser({ name: newName('Uma'), gender: 'FEMALE' })

  const page = await openPage(browser, newbie, '/home')
  await expect(page.getByRole('status')).toContainText('You are not verified yet')
  await page.goto('/search')
  await fillRoute(page, route)
  await page.getByRole('button', { name: 'Search' }).click()

  // Browsing works.
  const tripCard = page.getByRole('region', { name: 'Search results' }).getByRole('article', { name: owner.name, exact: true })
  await expect(tripCard).toBeVisible()

  await tripCard.getByRole('button', { name: 'Send request' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Verify your ID before sending requests')
  await expect(tripCard.getByText('Request sent')).toHaveCount(0)

  // ID submitted but not approved yet: still refused.
  await submitId(newbie)
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Verify your ID before sending requests')

  await page.goto('/requests?box=outgoing')
  await expect(page.getByText('You have not sent any requests yet.')).toBeVisible()
})
