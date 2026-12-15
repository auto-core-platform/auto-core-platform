import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { DE_FULLSTACK_CUSTOMERS, DE_FULLSTACK_GLOBAL_SEARCH } from './de-copy.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

// Pre-existing app-shell React warning, not part of this flow (same as vendor-create-without-brand).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

async function createCustomer(request: APIRequestContext, firstName: string, lastName: string) {
  const fixture = loadE2eFullstackFixture()
  const response = await request.post(`http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api/customers`, {
    headers: { Authorization: `Bearer ${fixture.authToken}` },
    data: { type: 'PRIVATE', first_name: firstName, last_name: lastName },
  })
  expect(response.ok(), `POST /customers failed: ${response.status()} ${await response.text()}`).toBeTruthy()
}

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING) && !msg.text().startsWith('Failed to load resource')) {
      errors.push(msg.text())
    }
  })
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() >= 400) errors.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return errors
}

test.describe('Full-stack phonetic and folded customer name search (AUT-1250)', () => {
  test('WHEN "Meier" is typed in Strg+K THEN customer "Mayer" is listed under "Meinten Sie …"', async ({
    page,
    request,
  }, testInfo) => {
    const errors = collectErrors(page)
    await createCustomer(request, 'Hans', 'Mayer')

    await gotoWithReadySession(page, '/dashboard')
    await page.keyboard.press('ControlOrMeta+k')
    const input = page.getByPlaceholder(DE_FULLSTACK_GLOBAL_SEARCH.placeholder)
    await expect(input).toBeVisible()
    await input.fill('Meier')

    const didYouMean = page.getByTestId('global-search-did-you-mean')
    await expect(didYouMean).toBeVisible()
    await expect(didYouMean.getByRole('option', { name: /Hans Mayer/ }).first()).toBeVisible()
    await expect(didYouMean).toContainText(DE_FULLSTACK_GLOBAL_SEARCH.didYouMean)
    await testInfo.attach('phonetic-meier-finds-mayer-did-you-mean-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN "Groessmann" is searched in the customer list THEN customer "Größmann" is shown', async ({
    page,
    request,
  }, testInfo) => {
    const errors = collectErrors(page)
    await createCustomer(request, 'Karl', 'Größmann')

    await gotoWithReadySession(page, '/customers')
    await expect(page.getByRole('heading', { level: 1, name: DE_FULLSTACK_CUSTOMERS.listTitle })).toBeVisible()
    await page.getByPlaceholder(DE_FULLSTACK_CUSTOMERS.listSearchPlaceholder).fill('Groessmann')

    const row = page.locator('[data-table-row="true"]', { hasText: 'Größmann' }).first()
    await expect(row).toBeVisible()
    await testInfo.attach('folded-groessmann-finds-groessmann-list-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
