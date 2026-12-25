import { expect, test } from '../fixtures'
import { createVerifiedUser, dayFromNow, matchTrips, newName, openPage, postTrip, sendMessage } from '../helpers/app'

// On a phone the chat fills the whole screen (its own top bar replaces the app header and the tab bar is hidden):
// only the message list scrolls, and the composer ends at the bottom edge and never hides the newest message.
// Checked on two common phone sizes.
test('a long chat fits the phone screen: composer at the bottom edge, newest message above the composer', async ({ admin, browser }) => {
  const route = { from: 'Chennai', to: 'Pondicherry', dateFrom: dayFromNow(80), dateTo: dayFromNow(82) }
  const mine = await createVerifiedUser(admin, { name: newName('Maya'), gender: 'FEMALE' })
  const theirs = await createVerifiedUser(admin, { name: newName('Nila'), gender: 'FEMALE' })
  const myTrip = await postTrip(mine, route)
  const theirTrip = await postTrip(theirs, route)
  const request = await matchTrips(mine, myTrip.id, theirs, theirTrip.id)
  for (let i = 1; i <= 20; i++) {
    await sendMessage(i % 2 ? mine : theirs, request.id, `Message number ${i} about the ${i % 2 ? 'train' : 'hotel'} plan for the trip`)
  }
  await sendMessage(mine, request.id, 'Mine last')
  await sendMessage(theirs, request.id, 'Theirs last')

  const page = await openPage(browser, mine, `/chat/${request.id}`)
  for (const size of [{ width: 375, height: 812 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(size)
    await page.goto(`/chat/${request.id}`)
    const messages = page.getByRole('list', { name: 'Messages' })
    await expect(messages).toContainText('Theirs last')

    const box = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!
    const composer = await box(page.getByLabel('Message', { exact: true }).locator('xpath=ancestor::form'))
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('list')).toBeHidden()
    const lastMessage = await box(messages.getByRole('listitem').last())
    const mineBubble = await box(messages.getByText('Mine last').locator('xpath=ancestor::div[1]'))
    const theirBubble = await box(messages.getByText('Theirs last').locator('xpath=ancestor::div[1]'))

    const scrollHeight = await page.evaluate(() => document.scrollingElement!.scrollHeight)
    expect(scrollHeight, `page does not scroll at ${size.width}x${size.height}`).toBeLessThanOrEqual(size.height)
    expect(composer.y + composer.height, 'composer ends at the bottom edge').toBeLessThanOrEqual(size.height + 0.5)
    expect(lastMessage.y + lastMessage.height, 'newest message ends above the composer').toBeLessThanOrEqual(composer.y + 0.5)
    expect(mineBubble.x + mineBubble.width, 'my bubble is on the right').toBeGreaterThan(theirBubble.x + theirBubble.width)

    // Screen readers scroll to the text they read. The sr-only sender prefix of an old message must not move the shell.
    const shell = page.getByRole('main').locator('xpath=..')
    const sizes = await shell.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
    expect(sizes.scrollHeight, 'the shell has nothing to scroll').toBeLessThanOrEqual(sizes.clientHeight)
    await messages.getByRole('listitem').first().locator('.sr-only').evaluate((el) => el.scrollIntoView())
    expect(await shell.evaluate((el) => el.scrollTop), 'the shell stays put').toBe(0)
    expect((await box(page.getByRole('link', { name: 'Back to Chats' }))).y, 'the chat top bar stays on screen').toBeGreaterThanOrEqual(0)
    console.log(`LAYOUT ${size.width}x${size.height}`, JSON.stringify({ scrollHeight, composer, lastMessage }))
  }
})
