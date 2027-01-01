import type { Locator } from '@playwright/test'
import { expect, test } from '../fixtures'
import { createUser, dayFromNow, fillRoute, newName, openDeckList, openPage, postTrip, type Session } from '../helpers/app'

// BR-6, BR-7, BR-8: post a trip, and the two-way gender rule of the deck (each user sees the deck of their own trip).
const route = { from: 'Jaipur', to: 'Manali', dateFrom: dayFromNow(40), dateTo: dayFromNow(45) }

const traveller = (deck: Locator, user: Session) => deck.getByRole('heading', { name: user.name, exact: true })

test('two-way gender filter decides who is in whose deck; "Other" only meets "Anyone"', async ({ browser }) => {
  const fiona = await createUser({ name: newName('Fiona'), gender: 'FEMALE' }) // F, women only
  const manu = await createUser({ name: newName('Manu'), gender: 'MALE' }) // M, men only
  const max = await createUser({ name: newName('Max'), gender: 'MALE' }) // M, anyone
  const otto = await createUser({ name: newName('Otto'), gender: 'OTHER' }) // Other, anyone
  const mia = await createUser({ name: newName('Mia'), gender: 'FEMALE' }) // F, anyone

  // Fiona posts her "Women only" trip through the UI and finds it in My trips.
  const fionaPage = await openPage(browser, fiona, '/trips/new')
  await fillRoute(fionaPage, { ...route, lookingFor: 'Women only' })
  await fionaPage.getByLabel('Note (optional)').fill('Early train please')
  await fionaPage.getByRole('button', { name: 'Post trip' }).click()
  await expect(fionaPage).toHaveURL(/\/trips$/)
  const mine = fionaPage.getByRole('article', { name: 'Jaipur → Manali' })
  await expect(mine).toContainText('Looking for: Women only')
  await expect(mine).toContainText('Early train please')

  await postTrip(manu, { ...route, lookingFor: 'MEN' })
  await postTrip(max, { ...route, lookingFor: 'ANY' })
  await postTrip(otto, { ...route, lookingFor: 'ANY' })
  await postTrip(mia, { ...route, lookingFor: 'ANY' })

  // Each deck is checked in the list view, which shows the whole deck. Expected names are waited for first,
  // so the "not there" checks run on a loaded deck.
  const check = async (user: Session, sees: Session[], hidden: Session[]) => {
    const page = user === fiona ? fionaPage : await openPage(browser, user)
    const deck = await openDeckList(page)
    for (const other of sees) await expect(traveller(deck, other)).toBeVisible()
    for (const other of hidden) await expect(traveller(deck, other)).toHaveCount(0)
    await expect(traveller(deck, user)).toHaveCount(0) // never your own trip
  }

  // Women-only trip: only women who also accept her.
  await check(fiona, [mia], [manu, max, otto])
  // Anyone trip of a man: sees men-only and open trips, not the women-only trip of Fiona.
  await check(max, [manu, otto, mia], [fiona])
  // Men-only trip: only men; "Other" and women are out.
  await check(manu, [max], [fiona, otto, mia])
  // "Other": only trips that are open to anyone; Manu's men-only trip is out.
  await check(otto, [max, mia], [fiona, manu])
  // A woman with an "Anyone" trip sees the women-only trip and open trips, but not the men-only one.
  await check(mia, [fiona, max, otto], [manu])
})

test('the deck card shows the traveller and the trip', async ({ browser }) => {
  const route2 = { from: 'Udaipur', to: 'Rishikesh', dateFrom: dayFromNow(46), dateTo: dayFromNow(48) }
  const owner = await createUser({ name: newName('Olga'), gender: 'FEMALE' })
  const viewer = await createUser({ name: newName('Vera'), gender: 'FEMALE' })
  await postTrip(owner, route2)
  await postTrip(viewer, route2)
  const page = await openPage(browser, viewer, '/search')
  const card = page.getByRole('article', { name: owner.name, exact: true })
  await expect(card).toContainText('Udaipur → Rishikesh')
  // Languages are in the profile sheet behind the card's "About" button.
  await card.getByRole('button', { name: `About ${owner.name}` }).click()
  await expect(page.getByRole('dialog', { name: owner.name })).toContainText('Speaks English')
  await page.getByRole('button', { name: 'Close', exact: true }).click() // not the "Close tip" button of the tip banner
  await expect(card.getByRole('img', { name: `Photo of ${owner.name}` })).toBeVisible()
})

test('without an open trip the deck shows who is going and offers to post one', async ({ browser }) => {
  const user = await createUser()
  const page = await openPage(browser, user, '/search')
  await expect(page.getByRole('heading', { name: "See who's going" })).toBeVisible()
  await page.getByRole('link', { name: 'Post a trip' }).click()
  await expect(page.getByRole('heading', { name: 'Post a trip' })).toBeVisible()
})
