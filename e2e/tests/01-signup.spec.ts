import { expect, test } from '../fixtures'
import { image, newName, newPhone, readOtp, requestOtpInUi } from '../helpers/app'

// BR-1, BR-2, BR-3, BR-4, BR-16: OTP sign-up, consent only for a new number, profile with photo, ID and live selfie submission.
test('new user signs up with OTP, accepts terms once, completes the profile and submits an ID', async ({ page }) => {
  const phone = newPhone()
  const name = newName('Riya')

  await page.goto('/')
  await page.getByRole('link', { name: 'Log in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()

  await requestOtpInUi(page, phone)
  const code = await readOtp(phone)
  await page.getByLabel('6-digit code').fill(code)
  // The consent box is not there until the server says this number is new.

  await page.getByRole('button', { name: 'Verify and log in' }).click()
  await expect(page.getByRole('alert')).toContainText('Tick the box above')
  const consent = page.getByRole('checkbox', { name: /I am 18 or older and agree/ })
  await expect(consent).toBeVisible()
  await consent.check()
  await page.getByRole('button', { name: 'Verify and log in' }).click()

  // New account: no profile yet, so the app asks for it.
  await expect(page.getByRole('heading', { name: 'Set up your profile' })).toBeVisible()
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Date of birth').fill('1996-05-20')
  await page.getByLabel('Female').check()
  await page.getByLabel('Home city').fill('Jaipur')
  await page.getByRole('option', { name: /^Jaipur,/ }).click()
  await page.getByRole('button', { name: 'English' }).click()
  await page.getByLabel('Photo', { exact: true }).setInputFiles(image('photo.png'))
  await expect(page.getByRole('img', { name: 'Your profile photo' })).toBeVisible()
  await page.getByRole('button', { name: 'Save profile' }).click()

  await expect(page.getByRole('heading', { name: `Hi, ${name.split(' ')[0]}` })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('You are not verified yet')

  // ID submission: the user ends up waiting for the admin.
  await page.getByRole('link', { name: 'Verify my ID' }).click()
  await page.getByLabel('Photo or scan of your ID').setInputFiles(image('id.png'))
  await page.getByLabel('Last 4 characters of the ID number').fill('1234')
  // The selfie is live camera only (no file input): the browser runs with a fake camera (playwright.config.ts).
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByText('Your pose')).toBeVisible()
  await page.getByRole('button', { name: 'Take photo' }).click()
  await expect(page.getByRole('img', { name: 'Your selfie' })).toBeVisible()
  await page.getByRole('button', { name: 'Submit for verification' }).click()
  await expect(page.getByRole('status')).toContainText('Your ID is under review')
  await expect(page.getByRole('status')).toContainText('XXXX-XXXX-1234')

  await page.getByRole('link', { name: 'Home' }).click()
  await expect(page.getByRole('status')).toContainText('Your ID is under review')

  // Same number again: an existing account is not asked for consent a second time.
  await page.getByRole('link', { name: 'Profile' }).click() // Log out lives on the Profile hub
  await page.getByRole('button', { name: 'Log out' }).click()
  await requestOtpInUi(page, phone)
  await page.getByLabel('6-digit code').fill(await readOtp(phone))
  await page.getByRole('button', { name: 'Verify and log in' }).click()
  await expect(page.getByRole('heading', { name: `Hi, ${name.split(' ')[0]}` })).toBeVisible()
})
