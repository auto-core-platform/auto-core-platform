import { test, expect, type Page } from '@playwright/test'

// TEMPORARY: proves the UI burn-in in CI. Removed again in the next commit.
const spin = (page: Page) =>
  page.evaluate(() => {
    const start = performance.now()
    let sum = 0
    for (let i = 0; i < 60_000_000; i += 1) sum += i % 7
    return sum > 0 ? performance.now() - start : 0
  })

test('the test page is slower than a page the spec opens itself', async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage()
  await other.goto('/')
  await page.goto('/login')
  await page.goto('/')
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => void window.open('about:blank'))
  const [slow, slowPopup, normal] = [await spin(page), await spin(await popup), await spin(other)]
  console.log(`BURN-IN PROOF page ${slow.toFixed(0)} ms, popup ${slowPopup.toFixed(0)} ms, normal ${normal.toFixed(0)} ms, ratio ${(slow / normal).toFixed(2)}`)
})

test('fails in exactly 3 of 10 runs', async ({ page }, testInfo) => {
  await page.setContent('<p>ready</p>')
  await expect(page.locator('p')).toHaveText('ready')
  expect([2, 5, 8]).not.toContain(testInfo.repeatEachIndex)
})
