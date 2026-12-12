import { expect, test } from '../fixtures'
import { createUser, createVerifiedUser, dayFromNow, fillRoute, newName, openPage, postTrip } from '../helpers/app'

// BR-13, BR-15: a report reaches the admin, a ban signs the user out at once and the number cannot log in again.
test('report, admin ban, banned user is signed out and the number cannot log in again', async ({ admin, browser }) => {
  const route = { from: 'Chennai', to: 'Ooty', dateFrom: dayFromNow(80), dateTo: dayFromNow(82) }
  const reported = await createUser({ name: newName('Rohan'), gender: 'MALE' })
  const reporter = await createVerifiedUser(admin, { name: newName('Rhea'), gender: 'FEMALE' })
  await postTrip(reported, route)

  const reportedPage = await openPage(browser, reported, '/trips') // logged in and open while the ban happens
  const reporterPage = await openPage(browser, reporter, '/search')

  // The reporter finds the trip and reports its owner.
  await fillRoute(reporterPage, route)
  await reporterPage.getByRole('button', { name: 'Search' }).click()
  const tripCard = reporterPage.getByRole('region', { name: 'Search results' }).getByRole('article', { name: reported.name, exact: true })
  await tripCard.getByRole('button', { name: 'More' }).click()
  await reporterPage.getByRole('button', { name: 'Report' }).click()
  const dialog = reporterPage.getByRole('dialog', { name: `Report ${reported.name}` })
  await dialog.getByLabel('Reason').selectOption({ label: 'Harassment' })
  await dialog.getByLabel('Details (optional)').fill('Sent me abusive messages')
  await dialog.getByRole('button', { name: 'Send report' }).click()
  await expect(dialog.getByRole('status')).toContainText('We will review your report within 24 hours')

  // Admin sees the report with the reason and bans.
  await admin.goto('/admin/reports')
  const report = admin.getByRole('article', { name: `Report about ${reported.name}`, exact: true })
  await expect(report).toContainText('HARASSMENT')
  await expect(report).toContainText('Sent me abusive messages')
  await report.getByRole('button', { name: 'Ban', exact: true }).click()
  await report.getByRole('button', { name: 'Confirm ban' }).click()
  await expect(report).toBeHidden()
  await admin.getByRole('link', { name: 'Banned' }).click()
  await expect(admin.getByRole('article', { name: reported.name, exact: true })).toBeVisible()

  // The banned user's open page drops to the login page with the suspension message, without any click.
  await expect(reportedPage).toHaveURL(/\/login$/)
  await expect(reportedPage.getByRole('alert')).toContainText('Your account has been suspended')
  await expect(reportedPage.getByRole('button', { name: 'Log out' })).toHaveCount(0)

  // Same number cannot get a code and log in again, also not after a fresh load.
  await reportedPage.goto('/login')
  await reportedPage.getByLabel('Mobile number').fill(reported.phone.replace('+91', ''))
  await reportedPage.getByRole('button', { name: 'Send OTP' }).click()
  await expect(reportedPage.getByRole('alert')).toContainText('Your account has been suspended')
  await expect(reportedPage.getByLabel('6-digit code')).toHaveCount(0)

  // The banned user's trip is no longer found.
  await reporterPage.goto('/search')
  await fillRoute(reporterPage, route)
  await reporterPage.getByRole('button', { name: 'Search' }).click()
  await expect(reporterPage.getByText('No travellers found for this route and these dates yet.')).toBeVisible()
})
