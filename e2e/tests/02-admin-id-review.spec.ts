import { expect, test } from '../fixtures'
import { createPendingUser, openPage } from '../helpers/app'

// BR-4, BR-15: the admin looks at the ID image and approves, or rejects with a reason the user then sees.
test('admin views the ID image and approves; the user becomes verified', async ({ admin, browser }) => {
  const user = await createPendingUser()
  const userPage = await openPage(browser, user, '/home')
  await expect(userPage.getByRole('status')).toContainText('Your ID is under review')

  await admin.goto('/admin/verifications')
  const card = admin.getByRole('article', { name: user.name, exact: true })
  await expect(card).toContainText('Masked Aadhaar: XXXX-XXXX-1234')
  // Not allowed to approve before the ID has been looked at.
  await expect(card.getByRole('button', { name: 'Approve' })).toBeDisabled()

  await card.getByRole('button', { name: 'View ID' }).click()
  const idImage = card.getByRole('img', { name: `ID document of ${user.name}` })
  await expect(idImage).toBeVisible()
  await expect.poll(() => idImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

  await card.getByRole('button', { name: 'Approve' }).click()
  await expect(card).toBeHidden()

  // The home page shows no banner once approved; the verify page states the status.
  await userPage.goto('/verify')
  await expect(userPage.getByRole('status')).toContainText('You are verified.')
})

test('admin rejects an ID with a reason and the user sees that reason', async ({ admin, browser }) => {
  const user = await createPendingUser()
  const reason = 'The photo of the ID is blurry, please upload a clearer one'

  await admin.goto('/admin/verifications')
  const card = admin.getByRole('article', { name: user.name, exact: true })
  await card.getByRole('button', { name: 'Reject' }).click()
  // A reason is required.
  await card.getByRole('button', { name: 'Confirm reject' }).click()
  await expect(card).toContainText('Write a reason of 3 to 300 characters.')
  await card.getByLabel(/Reason for rejection/).fill(reason)
  await card.getByRole('button', { name: 'Confirm reject' }).click()
  await expect(card).toBeHidden()

  const userPage = await openPage(browser, user, '/verify')
  await expect(userPage.getByRole('status')).toContainText('Your ID was rejected')
  await expect(userPage.getByRole('status')).toContainText(reason)
  // A rejected user may try again.
  await expect(userPage.getByRole('button', { name: 'Submit for verification' })).toBeVisible()
})
