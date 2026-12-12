import { test as base, type Page } from '@playwright/test'
import { openPage, signUp } from './helpers/app'
import { ADMIN_PHONE } from './helpers/env'

export { expect } from '@playwright/test'

// One admin browser per run: the admin phone may only ask for 3 OTP codes per 10 minutes, so it signs in once.
export const test = base.extend<object, { admin: Page }>({
  admin: [
    async ({ browser }, use) => {
      const page = await openPage(browser, await signUp(ADMIN_PHONE), '/admin/verifications')
      await use(page)
      await page.context().close()
    },
    { scope: 'worker' },
  ],
})
