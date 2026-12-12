import { expect, test } from '../fixtures'
import { createVerifiedUser, dayFromNow, fillRoute, newName, openPage, postTrip } from '../helpers/app'

// BR-9, BR-10, BR-11, BR-14: request, accept, live chat in two browsers, phone sharing that shows and hides live.
test('request is accepted, both sides chat live and phone sharing appears and disappears live', async ({ admin, browser }) => {
  const route = { from: 'Delhi', to: 'Shimla', dateFrom: dayFromNow(50), dateTo: dayFromNow(53) }
  const owner = await createVerifiedUser(admin, { name: newName('Olivia'), gender: 'FEMALE' })
  const sender = await createVerifiedUser(admin, { name: newName('Sana'), gender: 'FEMALE' })
  await postTrip(owner, route)

  const ownerPage = await openPage(browser, owner, '/home') // second browser: stays open the whole time
  const senderPage = await openPage(browser, sender, '/search')

  // Sender finds the trip and sends a request.
  await fillRoute(senderPage, route)
  await senderPage.getByRole('button', { name: 'Search' }).click()
  const tripCard = senderPage.getByRole('region', { name: 'Search results' }).getByRole('article', { name: owner.name, exact: true })
  await tripCard.getByRole('button', { name: 'Send request' }).click()
  await senderPage.getByLabel('Message (optional)').fill('Hi, shall we travel together?')
  await senderPage.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(tripCard.getByText('Request sent')).toBeVisible()

  // Owner's bell updates without a reload.
  await expect(ownerPage.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  await ownerPage.getByRole('link', { name: 'Requests' }).click()
  const incoming = ownerPage.getByRole('article', { name: sender.name, exact: true })
  await expect(incoming).toContainText('Hi, shall we travel together?')
  await expect(incoming).toContainText('Pending')

  // Chat is locked until the owner accepts.
  await senderPage.goto('/requests?box=outgoing')
  const outgoing = senderPage.getByRole('article', { name: owner.name, exact: true })
  await expect(outgoing).toContainText('Pending')
  await expect(outgoing.getByRole('link', { name: 'Open chat' })).toHaveCount(0)

  await incoming.getByRole('button', { name: 'Accept' }).click()
  await expect(incoming).toContainText('Accepted')
  // The sender's list changes by itself.
  await expect(outgoing).toContainText('Accepted')

  await incoming.getByRole('link', { name: 'Open chat' }).click()
  await outgoing.getByRole('link', { name: 'Open chat' }).click()
  await expect(ownerPage.getByRole('heading', { name: sender.name })).toBeVisible()
  await expect(senderPage.getByRole('heading', { name: owner.name })).toBeVisible()
  const ownerMessages = ownerPage.getByRole('region', { name: 'Conversation' })
  const senderMessages = senderPage.getByRole('region', { name: 'Conversation' })
  await expect(ownerMessages).toContainText('No messages yet')

  // Messages arrive on the other side without a reload, both ways.
  await senderPage.getByLabel('Message', { exact: true }).fill('Hello Olivia, which train are you taking?')
  await senderPage.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(senderMessages.getByRole('list', { name: 'Messages' })).toContainText('Hello Olivia, which train are you taking?')
  await expect(ownerMessages.getByRole('list', { name: 'Messages' })).toContainText('Hello Olivia, which train are you taking?')

  await ownerPage.getByLabel('Message', { exact: true }).fill('The 6 am Shatabdi.')
  await ownerPage.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(senderMessages.getByRole('list', { name: 'Messages' })).toContainText('The 6 am Shatabdi.')

  // Phone sharing: nothing is shown until the other person shares; stopping hides it again.
  await expect(ownerMessages).toBeVisible()
  await expect(ownerPage.getByText(`${sender.name}'s number`)).toHaveCount(0)
  await expect(ownerPage.getByText(`${sender.name} has not shared their number.`)).toBeVisible()
  await expect(ownerPage.getByText(sender.phone)).toHaveCount(0)

  await senderPage.getByRole('checkbox', { name: 'Share my phone number' }).check()
  const telLink = ownerPage.getByRole('link', { name: sender.phone })
  await expect(telLink).toBeVisible()
  await expect(telLink).toHaveAttribute('href', `tel:${sender.phone}`)
  // The owner has not shared hers, so the sender still sees nothing.
  await expect(senderPage.getByText(`${owner.name} has not shared their number.`)).toBeVisible()

  await senderPage.getByRole('checkbox', { name: 'Share my phone number' }).uncheck()
  await expect(telLink).toBeHidden()
  await expect(ownerPage.getByText(`${sender.name} has not shared their number.`)).toBeVisible()
})
