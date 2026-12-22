import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import salesDe from '../../../locales/de/sales.json' with { type: 'json' }
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

// Pre-existing app-shell React warning, not part of this flow (same as customer-phonetic-search).
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

// Longer than the 750 ms autosave debounce, so a wrongly scheduled save would have arrived.
const AUTOSAVE_SETTLE_MS = 1_500

const API = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`

type StoredLine = { quantity: string | number; unit_price: string | number }

/** The stored `sales_order_items` row of a one-line order, as the API returns it. */
async function storedLine(request: APIRequestContext, orderId: string, token: string) {
  const response = await request.get(`${API}/sales-orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(response.ok()).toBeTruthy()
  const { items } = (await response.json()) as { items: StoredLine[] }
  return { quantity: Number(items[0]?.quantity), unit_price: Number(items[0]?.unit_price) }
}

async function createOrder(request: APIRequestContext) {
  const fixture = loadE2eFullstackFixture()
  const response = await request.post(`${API}/sales-orders`, {
    headers: { Authorization: `Bearer ${fixture.authToken}` },
    data: {
      customer_id: fixture.customerId,
      items: [{ description: 'Getriebe', quantity: 1, unit_price: 1, tax_rate: 20 }],
    },
  })
  expect(response.ok()).toBeTruthy()
  const { id } = (await response.json()) as { id: string }
  return { id, token: fixture.authToken }
}

async function typeIntoField(page: Page, selector: string, text: string) {
  const field = page.locator(selector)
  await field.click()
  await field.pressSequentially(text, { delay: 30 })
  await field.blur()
}

test.describe('Full-stack sales order line input (AUT-3354)', () => {
  test.use({ locale: 'de-AT' })

  test('WHEN amounts and quantities are typed as in Austria THEN sales_order_items holds them as written', async ({
    page,
    request,
  }, testInfo) => {
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith(KNOWN_SHELL_WARNING)) errors.push(msg.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 400) errors.push(`${res.url()} ${res.status()}`)
    })

    const { id, token } = await createOrder(request)
    await gotoWithReadySession(page, `/sales-orders/${id}`)
    // Phone width only now: the session check above reads the tenant name, which the narrow shell hides.
    await page.setViewportSize({ width: 375, height: 812 })

    const cases = [
      { field: 'price', typed: '1.200', shown: '1.200,00', stored: 1200, shot: 'sales-order-line-input-price-1200-de-375' },
      { field: 'price', typed: '12.5', shown: '12,50', stored: 12.5, shot: 'sales-order-line-input-price-12-50-de-375' },
      {
        field: 'price',
        typed: '1.200,00',
        shown: '1.200,00',
        stored: 1200,
        shot: 'sales-order-line-input-price-1200-cents-de-375',
      },
      { field: 'price', typed: '1.234,56', shown: '1.234,56', stored: 1234.56 },
      { field: 'quantity', typed: '1.500', shown: '1.500', stored: 1500, shot: 'sales-order-line-input-quantity-1500-de-375' },
      { field: 'quantity', typed: '2.000', shown: '2.000', stored: 2000 },
      { field: 'quantity', typed: '1.234,5', shown: '1.234,5', stored: 1234.5 },
    ] as const

    for (const testCase of cases) {
      const { field, typed, shown, stored } = testCase
      await typeIntoField(page, `#line-0-${field}`, typed)
      await expect(page.locator(`#line-0-${field}`)).toHaveValue(shown)
      const column = field === 'price' ? 'unit_price' : 'quantity'
      await expect
        .poll(async () => (await storedLine(request, id, token))[column], { message: `${field} ${typed}` })
        .toBe(stored)
      if ('shot' in testCase) {
        await expect(page.getByText(commonDe.documentSave.saved)).toBeVisible()
        await testInfo.attach(testCase.shot, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      }
    }

    await expect(page.getByText(commonDe.documentSave.saved)).toBeVisible()
    await testInfo.attach('sales-order-line-input-stored-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await typeIntoField(page, '#line-0-price', '1e3')
    await expect(page.getByRole('alert').filter({ hasText: salesDe.lineNumber.format })).toBeVisible()
    await expect(page.getByText(commonDe.documentSave.invalid)).toBeVisible()
    await page.waitForTimeout(AUTOSAVE_SETTLE_MS)
    expect((await storedLine(request, id, token)).unit_price).toBe(1234.56)
    await testInfo.attach('sales-order-line-input-rejected-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors, 'console, page and API errors').toEqual([])
  })
})
