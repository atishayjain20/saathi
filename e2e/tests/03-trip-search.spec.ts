import { expect, test } from '../fixtures'
import { createUser, dayFromNow, fillRoute, newName, openPage, postTrip, type Session } from '../helpers/app'
import type { Page } from '@playwright/test'

// BR-6, BR-7, BR-8: post a trip, and the two-way gender rule of the search.
const route = { from: 'Jaipur', to: 'Manali', dateFrom: dayFromNow(40), dateTo: dayFromNow(45) }
const searchDates = { dateFrom: dayFromNow(42), dateTo: dayFromNow(43) } // overlaps the trips above

async function search(page: Page, lookingFor: 'Anyone' | 'Women only' | 'Men only') {
  await page.goto('/search')
  await fillRoute(page, { from: route.from, to: route.to, ...searchDates, lookingFor })
  await page.getByRole('button', { name: 'Search' }).click()
}

const results = (page: Page) => page.getByRole('region', { name: 'Search results' })
const card = (page: Page, user: Session) => results(page).getByRole('article', { name: user.name, exact: true })

test('two-way gender filter hides trips both ways and shows "Other" only in Anyone searches', async ({ browser }) => {
  const fiona = await createUser({ name: newName('Fiona'), gender: 'FEMALE' })
  const max = await createUser({ name: newName('Max'), gender: 'MALE' })
  const otto = await createUser({ name: newName('Otto'), gender: 'OTHER' })
  const mia = await createUser({ name: newName('Mia'), gender: 'FEMALE' })

  // Fiona posts her "Women only" trip through the UI.
  const fionaPage = await openPage(browser, fiona, '/trips/new')
  await fillRoute(fionaPage, { ...route, lookingFor: 'Women only' })
  await fionaPage.getByLabel('Note (optional)').fill('Early train please')
  await fionaPage.getByRole('button', { name: 'Post trip' }).click()
  await expect(fionaPage).toHaveURL(/\/trips$/)
  const mine = fionaPage.getByRole('article').filter({ hasText: 'Jaipur → Manali' })
  await expect(mine).toContainText('Women only')
  await expect(mine).toContainText('Early train please')

  await postTrip(max, { ...route, lookingFor: 'ANY' })
  await postTrip(otto, { ...route, lookingFor: 'ANY' })

  // Male searcher: Fiona's "Women only" trip is hidden; Otto's open trip is shown.
  const maxPage = await openPage(browser, max)
  await search(maxPage, 'Anyone')
  await expect(card(maxPage, otto)).toBeVisible()
  await expect(card(maxPage, fiona)).toHaveCount(0)
  await expect(card(maxPage, max)).toHaveCount(0) // never his own trip

  // "Other" searcher: Fiona's trip does not allow "Other", Max's does.
  const ottoPage = await openPage(browser, otto)
  await search(ottoPage, 'Anyone')
  await expect(card(ottoPage, max)).toBeVisible()
  await expect(card(ottoPage, fiona)).toHaveCount(0)

  // Female searcher: sees Fiona's women-only trip, and the open trips of Max and Otto with "Anyone".
  const miaPage = await openPage(browser, mia)
  await search(miaPage, 'Anyone')
  await expect(card(miaPage, fiona)).toBeVisible()
  await expect(card(miaPage, fiona)).toContainText('Early train please')
  await expect(card(miaPage, max)).toBeVisible()
  await expect(card(miaPage, otto)).toBeVisible()

  // Her own preference counts too: "Women only" keeps Fiona and drops Max (male) and Otto ("Other" matches only "Anyone").
  await search(miaPage, 'Women only')
  await expect(card(miaPage, fiona)).toBeVisible()
  await expect(card(miaPage, max)).toHaveCount(0)
  await expect(card(miaPage, otto)).toHaveCount(0)

  // "Men only" keeps Max and drops the women and Otto.
  await search(miaPage, 'Men only')
  await expect(card(miaPage, max)).toBeVisible()
  await expect(card(miaPage, fiona)).toHaveCount(0)
  await expect(card(miaPage, otto)).toHaveCount(0)
})

test('a search with no match says so and offers to post a trip', async ({ browser }) => {
  const user = await createUser()
  const page = await openPage(browser, user)
  await page.goto('/search')
  await fillRoute(page, { from: 'Udaipur', to: 'Rishikesh', ...searchDates })
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(page.getByText('No travellers found for this route and these dates yet.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Post a trip' })).toHaveAttribute('href', '/trips/new')
})
