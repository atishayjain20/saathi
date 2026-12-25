import { expect, test } from '../fixtures'
import { createUser, createVerifiedUser, dayFromNow, newName, openPage, postTrip, submitId } from '../helpers/app'

// BR-5: an unverified user can browse and skip, but cannot like. Waiting for the admin does not count as verified.
test('an unverified user cannot like, can skip and undo, also not while the ID is pending', async ({ admin, browser }) => {
  const route = { from: 'Mumbai', to: 'Lonavala', dateFrom: dayFromNow(60), dateTo: dayFromNow(62) }
  const owner = await createVerifiedUser(admin, { name: newName('Omar'), gender: 'MALE' })
  const newbie = await createUser({ name: newName('Uma'), gender: 'FEMALE' })
  await postTrip(owner, route)
  await postTrip(newbie, route)

  const page = await openPage(browser, newbie, '/home')
  await expect(page.getByRole('status')).toContainText('You are not verified yet')
  // With an open trip, Home offers "Find companions" for it (the Find tab is the other way in).
  await page.getByRole('link', { name: 'Find companions' }).click()

  // Browsing works: the card is there.
  const card = page.getByRole('article', { name: owner.name, exact: true })
  await expect(card).toBeVisible()

  // Like is refused with a way forward; the card stays.
  await page.getByRole('button', { name: `Like ${owner.name}` }).click()
  await expect(page.getByRole('alert')).toContainText('Verify your ID to like travellers')
  await expect(page.getByRole('link', { name: 'Verify now' })).toHaveAttribute('href', '/verify')
  await expect(card).toBeVisible()

  // Skip works, and Undo brings the card back.
  await page.getByRole('button', { name: `Skip ${owner.name}` }).click()
  await expect(page.getByText('No more travellers for this trip right now')).toBeVisible()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo skip' }).click()
  await expect(card).toBeVisible()

  // ID submitted but not approved yet: still refused.
  await submitId(newbie)
  await page.getByRole('button', { name: `Like ${owner.name}` }).click()
  await expect(page.getByRole('alert')).toContainText('Verify your ID to like travellers')
  await expect(card).toBeVisible()

  // Nothing came of it.
  await page.getByRole('link', { name: /^Chats/ }).click()
  await expect(page.getByText('No matches yet.')).toBeVisible()
})
