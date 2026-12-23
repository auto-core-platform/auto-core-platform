import { expect, test, type Page } from './fixtures/test'

/**
 * Checks e2e/fixtures/test.ts itself. The tests with test.fail() must end with the error of the fixture; each has a twin with
 * the same body that passes, so the body is not what fails.
 */
const UNMOCKED = '/api/e2e-strict-test/unmocked'
const MOCKED = '/api/e2e-strict-test/mocked'

/** An empty page of the web server, without the app and its requests. */
async function openBlank(page: Page) {
  await page.route(/\/blank$/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>blank</p>' }))
  await page.goto('/blank')
}

/** Sends a request and does not wait for it, like the last effect of a page. */
const send = (page: Page, url: string) => page.evaluate((target) => void fetch(target).catch(() => undefined), url)

/** Sends a request and waits until it is under way. */
async function sendAndSee(page: Page, url: string) {
  await Promise.all([page.waitForRequest(`**${url}`), send(page, url)])
}

const answer = (page: Page, url: string) => page.route(`**${url}`, (route) => route.fulfill({ json: {} }))

test.describe('An unmocked request fails the test', () => {
  test('WHEN it is sent last THEN the test fails after its body passed', async ({ page }) => {
    test.fail()
    await openBlank(page)
    await send(page, UNMOCKED)
  })

  test('WHEN a navigation cancels it THEN the test fails too', async ({ page }) => {
    test.fail()
    await openBlank(page)
    await sendAndSee(page, UNMOCKED)
    await page.goto('/blank')
  })

  test('WHEN a mock passes it on with route.continue() THEN the test fails', async ({ page }) => {
    test.fail()
    await page.route(`**${UNMOCKED}`, (route) => route.continue())
    await openBlank(page)
    await send(page, UNMOCKED)
  })

  test('WHEN a context of browser.newContext() sends it THEN the test fails', async ({ browser, baseURL }) => {
    test.fail()
    const context = await browser.newContext({ baseURL })
    const page = await context.newPage()
    await openBlank(page)
    await page.evaluate((url) => fetch(url).then(() => undefined), UNMOCKED)
    await context.close()
  })
})

test.describe('The same requests with a mock pass', () => {
  test('WHEN the last request is mocked or a shell default THEN the test passes', async ({ page }) => {
    await answer(page, MOCKED)
    await openBlank(page)
    await send(page, MOCKED)
    await send(page, '/api/me/sites')
  })

  test('WHEN a navigation cancels a mocked request THEN the test passes', async ({ page }) => {
    await page.route(`**${MOCKED}`, () => undefined)
    await openBlank(page)
    await sendAndSee(page, MOCKED)
    await page.goto('/blank')
  })

  test('WHEN a mock leaves the request without an answer THEN the test passes', async ({ page }) => {
    await page.route(`**${MOCKED}`, () => undefined)
    await openBlank(page)
    await send(page, MOCKED)
  })

  test('WHEN the test closes the page during a mocked request THEN it passes', async ({ page }) => {
    await page.route(`**${MOCKED}`, () => undefined)
    await openBlank(page)
    await sendAndSee(page, MOCKED)
    await page.close()
  })

  test('WHEN an own context sends a mocked request THEN the test passes', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL })
    const page = await context.newPage()
    await answer(page, MOCKED)
    await openBlank(page)
    await sendAndSee(page, MOCKED)
    await context.close()
  })
})

test.describe('A test about the missing backend', () => {
  test.use({ allowUnmockedApi: [`GET ${UNMOCKED}`] })

  test('WHEN it names the request THEN it sees the 502 of the web server and passes', async ({ page }) => {
    await openBlank(page)
    expect(await page.evaluate(async (url) => (await fetch(url)).status, UNMOCKED)).toBe(502)
  })

  test('WHEN another request has no mock THEN the test still fails', async ({ page }) => {
    test.fail()
    await openBlank(page)
    await send(page, `${UNMOCKED}-other`)
  })
})
