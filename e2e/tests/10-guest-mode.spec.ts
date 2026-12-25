import { expect, test } from '../fixtures'
import { createUser, dayFromNow, fillRoute, newName, openPage, readOtp } from '../helpers/app'

// docs/guest-mode-plan.md: a guest plans a trip without logging in; Find asks for a login and brings them back;
// the trip is then in their account and no longer on the device.
test('a guest posts a trip, is asked to log in for Find, and the trip moves into the account', async ({ browser }) => {
  const user = await createUser({ name: newName('Gita'), gender: 'FEMALE' })
  const route = { from: 'Jaipur', to: 'Manali', dateFrom: dayFromNow(60), dateTo: dayFromNow(64) }
  const page = await openPage(browser)

  await page.getByRole('link', { name: 'Plan a trip' }).first().click()
  await expect(page.getByRole('heading', { name: 'Post a trip' })).toBeVisible()
  await fillRoute(page, route)
  await page.getByRole('button', { name: 'Post trip' }).click()
  await expect(page).toHaveURL(/\/trips$/)
  const mine = page.getByRole('article', { name: 'Jaipur → Manali' })
  await expect(mine).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('saathi.guestTrips'))).not.toBeNull()

  // Find needs a login: the prompt says why, and the person comes back to Find afterwards.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Find' }).click()
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Log in to find travellers and chat.')
  await page.getByLabel('Mobile number').fill(user.phone.replace('+91', ''))
  await page.getByRole('button', { name: 'Send OTP' }).click()
  await page.getByLabel('6-digit code').fill(await readOtp(user.phone))
  await page.getByRole('button', { name: 'Verify and log in' }).click()
  await expect(page).toHaveURL(/\/search/)

  // The trip is now on the server, and the device is empty.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Trips' }).click()
  await expect(page.getByRole('article', { name: 'Jaipur → Manali' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('saathi.guestTrips'))).toBeNull()
})
