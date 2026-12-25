import { expect, test } from '../fixtures'
import { createVerifiedUser, dayFromNow, matchTrips, newName, openPage, postTrip, readOtp, requestOtpInUi } from '../helpers/app'

// BR-16: the user deletes the account; it is gone, the number starts fresh and the other side's chat closes.
test('deleting the account signs out, frees the number for a brand new sign-up and closes the other side\'s chat', async ({ admin, browser }) => {
  const route = { from: 'Bengaluru', to: 'Mysuru', dateFrom: dayFromNow(90), dateTo: dayFromNow(92) }
  const leaver = await createVerifiedUser(admin, { name: newName('Dev'), gender: 'MALE' })
  const stayer = await createVerifiedUser(admin, { name: newName('Esha'), gender: 'FEMALE' })
  const trip = await postTrip(leaver, route)
  const stayerTrip = await postTrip(stayer, route)
  const request = await matchTrips(stayer, stayerTrip.id, leaver, trip.id)

  const stayerPage = await openPage(browser, stayer, `/chat/${request.id}`)
  await expect(stayerPage.getByRole('region', { name: 'Conversation' })).toBeVisible()
  await expect(stayerPage.getByRole('heading', { name: leaver.name })).toBeVisible()
  const leaverPage = await openPage(browser, leaver, '/settings')

  // Delete from Settings: the confirm button stays off until DELETE is typed.
  await leaverPage.getByRole('button', { name: 'Delete my account' }).click()
  const dialog = leaverPage.getByRole('dialog', { name: 'Delete your account?' })
  const confirm = dialog.getByRole('button', { name: 'Yes, delete my account' })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('Type DELETE to confirm').fill('DELETE')
  await confirm.click()

  // Landing page with the notice.
  await expect(leaverPage).toHaveURL(/\/$/)
  await expect(leaverPage.getByRole('heading', { name: 'Find a verified solo travel companion on your route' })).toBeVisible()
  await expect(leaverPage.getByRole('status')).toContainText('Your account has been deleted')
  await expect(leaverPage.getByRole('button', { name: 'Log out' })).toHaveCount(0)

  // The other side's open chat closes, and the old name is gone.
  await expect(stayerPage.getByText('This chat is closed.')).toBeVisible()
  await expect(stayerPage.getByRole('region', { name: 'Conversation' })).toBeHidden()
  await expect(stayerPage.getByRole('heading', { name: 'Deleted user' })).toBeVisible()
  await expect(stayerPage.getByText(leaver.name)).toHaveCount(0)

  // Old session is dead after a reload: a page that needs a login leads to the login page. (/home is open to guests now.)
  await leaverPage.goto('/requests')
  await expect(leaverPage).toHaveURL(/\/login$/)

  // Same number again is a new account: it is asked for consent and starts with an empty profile.
  await requestOtpInUi(leaverPage, leaver.phone)
  await leaverPage.getByLabel('6-digit code').fill(await readOtp(leaver.phone))
  await leaverPage.getByRole('button', { name: 'Verify and log in' }).click()
  await expect(leaverPage.getByRole('checkbox', { name: /I am 18 or older and agree/ })).toBeVisible()
  await leaverPage.getByRole('checkbox', { name: /I am 18 or older and agree/ }).check()
  await leaverPage.getByRole('button', { name: 'Verify and log in' }).click()
  await expect(leaverPage.getByRole('heading', { name: 'Set up your profile' })).toBeVisible()
  await expect(leaverPage.getByLabel('Name')).toHaveValue('')

  // The request shows as cancelled for the other side.
  await stayerPage.goto('/requests')
  await expect(stayerPage.getByRole('article', { name: 'Deleted user', exact: true })).toContainText('Cancelled')
})
