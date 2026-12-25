import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { createVerifiedUser, dayFromNow, newName, openPage, postTrip } from '../helpers/app'

// BR-9, BR-10, BR-11, BR-14: mutual like makes a match, live chat in two browsers, phone sharing that shows and hides live.

/** A real pointer drag to the right (a right swipe) on the card. */
async function dragRight(page: Page, card: ReturnType<Page['getByRole']>) {
  const box = (await card.boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 40, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, y, { steps: 5 })
  await page.mouse.move(box.x + 240, y, { steps: 5 })
  await page.mouse.up()
}

test('a mutual like becomes a match, both sides chat live and phone sharing appears and disappears live', async ({ admin, browser }) => {
  const route = { from: 'Delhi', to: 'Shimla', dateFrom: dayFromNow(50), dateTo: dayFromNow(53) }
  const alice = await createVerifiedUser(admin, { name: newName('Alice'), gender: 'FEMALE' })
  const bella = await createVerifiedUser(admin, { name: newName('Bella'), gender: 'FEMALE' })
  await postTrip(alice, route)
  await postTrip(bella, route)

  const alicePage = await openPage(browser, alice, '/search') // stays open the whole time
  const bellaPage = await openPage(browser, bella, '/search')

  // Alice drags Bella's card to the right. Nothing is announced to either side.
  const bellaCard = alicePage.getByRole('article', { name: bella.name, exact: true })
  await expect(bellaCard).toBeVisible()
  await dragRight(alicePage, bellaCard)
  await expect(alicePage.getByText('No more travellers for this trip right now')).toBeVisible()
  await expect(alicePage.getByRole('dialog', { name: "It's a match!" })).toHaveCount(0)
  await bellaPage.getByRole('link', { name: /^Chats/ }).click()
  await expect(bellaPage.getByText('No matches yet.')).toBeVisible()
  await expect(bellaPage.getByRole('link', { name: 'Notifications', exact: true })).toBeVisible() // no unread count

  // Bella finds Alice's card and taps the check mark: it is a match, for her at once.
  await bellaPage.getByRole('link', { name: 'Find travellers' }).click()
  await expect(bellaPage.getByRole('article', { name: alice.name, exact: true })).toBeVisible()
  await bellaPage.getByRole('button', { name: `Like ${alice.name}` }).click()
  const matchDialog = bellaPage.getByRole('dialog', { name: "It's a match!" })
  await expect(matchDialog).toBeVisible()

  // Alice is told live, without a reload.
  await expect(alicePage.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  await alicePage.getByRole('link', { name: 'Notifications, 1 unread' }).click()
  await expect(alicePage.getByRole('link', { name: new RegExp(`It's a match with ${bella.name}`) })).toBeVisible()

  // Both open the chat.
  await matchDialog.getByRole('link', { name: 'Start chatting' }).click()
  await alicePage.getByRole('link', { name: new RegExp(`It's a match with ${bella.name}`) }).click()
  await expect(bellaPage.getByRole('heading', { name: alice.name })).toBeVisible()
  await expect(alicePage.getByRole('heading', { name: bella.name })).toBeVisible()
  const bellaChat = bellaPage.getByRole('region', { name: 'Conversation' })
  const aliceChat = alicePage.getByRole('region', { name: 'Conversation' })
  await expect(bellaChat).toContainText('No messages yet')

  // Messages arrive on the other side without a reload, both ways.
  await alicePage.getByLabel('Message', { exact: true }).fill('Hello Bella, which train are you taking?')
  await alicePage.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(aliceChat.getByRole('list', { name: 'Messages' })).toContainText('Hello Bella, which train are you taking?')
  await expect(bellaChat.getByRole('list', { name: 'Messages' })).toContainText('Hello Bella, which train are you taking?')

  await bellaPage.getByLabel('Message', { exact: true }).fill('The 6 am Shatabdi.')
  await bellaPage.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(aliceChat.getByRole('list', { name: 'Messages' })).toContainText('The 6 am Shatabdi.')

  // Phone sharing: nothing is shown until the other person shares; stopping hides it again.
  await expect(bellaPage.getByText(`${alice.name} has not shared their number.`)).toBeVisible()
  await expect(bellaPage.getByText(alice.phone)).toHaveCount(0)

  await alicePage.getByRole('checkbox', { name: 'Share my phone number' }).check()
  const telLink = bellaPage.getByRole('link', { name: alice.phone })
  await expect(telLink).toBeVisible()
  await expect(telLink).toHaveAttribute('href', `tel:${alice.phone}`)
  // Bella has not shared hers, so Alice still sees nothing.
  await expect(alicePage.getByText(`${bella.name} has not shared their number.`)).toBeVisible()

  await alicePage.getByRole('checkbox', { name: 'Share my phone number' }).uncheck()
  await expect(telLink).toBeHidden()
  await expect(bellaPage.getByText(`${alice.name} has not shared their number.`)).toBeVisible()

  // The match is in both Chats lists.
  await alicePage.getByRole('link', { name: 'Back to Chats' }).click() // the tab bar is hidden inside a chat on a phone
  await expect(alicePage.getByRole('article', { name: bella.name, exact: true }).getByRole('link', { name: 'Open chat' })).toBeVisible()
})
