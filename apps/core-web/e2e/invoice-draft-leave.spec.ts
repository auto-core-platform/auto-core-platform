import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-3322: leaving the draft right after an edit saves it, or says why it was not saved. */
const INVOICE_ID = 'inv-leave-1'
const EDIT_PATH = `/sales/invoices/${INVOICE_ID}/edit`
/** The list adds its sorting to the URL half a second after it opens. */
const LIST_URL = /\/sales\/invoices(\?sortField=date&sortDirection=desc)?$/

const draft = {
  id: INVOICE_ID,
  status: 'DRAFT',
  sales_order_id: 'so-leave-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com' },
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '10.00',
  total_tax: '2.00',
  total_gross: '12.00',
  allowed_tax_rates: [20],
  items: [{ id: 'line-1', description: 'Brake pads', quantity: '1', unit_price: '10', tax_rate: '20', line_total: '10' }],
}

async function setUp(page: Page, width: number, patchStatus = 200) {
  const savedPrices: number[] = []
  let stored = draft
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [UI_LANGUAGE_STORAGE_KEY, 'de'] as const,
  )
  await page.setViewportSize({ width, height: 900 })
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill(json({})))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`), (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill(json(stored))
    const price: number = route.request().postDataJSON().items[0].unitPrice
    savedPrices.push(price)
    if (patchStatus !== 200) return route.fulfill(json({ message: 'Server nicht erreichbar' }, patchStatus))
    stored = { ...draft, items: [{ ...draft.items[0], unit_price: String(price) }] }
    return route.fulfill(json(stored))
  })
  return savedPrices
}

const priceField = (page: Page) => page.locator('#line-0-price')

const backToOrder = (page: Page) => page.getByRole('link', { name: deSales.invoices.draft.backToOrderAria })

async function openDraft(page: Page, price = '10,00') {
  await page.goto(EDIT_PATH)
  await expect(priceField(page)).toHaveValue(price)
}

/** Sonner slides the toast in; wait until it stands still before the screenshot. */
async function waitForToast(page: Page) {
  await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
  await page.waitForTimeout(600)
}

/** The saved price is the evidence, and on a phone it starts below the fold. */
async function showPrice(page: Page) {
  await priceField(page).evaluate((field) => field.scrollIntoView({ block: 'center', inline: 'center' }))
  await expect(priceField(page)).toBeInViewport({ ratio: 1 })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Leaving the invoice draft right after an edit (AUT-3322)', () => {
  test('back link to the sales order saves the new price', async ({ page }, testInfo) => {
    const savedPrices = await setUp(page, 375)
    await openDraft(page)

    await priceField(page).fill('33')
    await backToOrder(page).click()

    await expect(page).toHaveURL(/\/sales-orders\/so-leave-1$/)
    await expect.poll(() => savedPrices).toEqual([33])
    await openDraft(page, '33,00')
    await showPrice(page)
    await attach(page, testInfo, 'invoice-draft-leave-back-link-saved-de-375')
  })

  test('browser back saves the new price', async ({ page }, testInfo) => {
    const savedPrices = await setUp(page, 375)
    await page.goto('/sales/invoices')
    await expect(page.locator('h1')).toBeVisible()
    // An in-app visit, so that "back" stays inside the app as it does for a user.
    await page.evaluate((path) => {
      window.history.pushState({ idx: 1, key: 'draft', usr: null }, '', path)
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
    }, EDIT_PATH)
    await expect(priceField(page)).toHaveValue('10,00')

    await priceField(page).fill('33')
    await page.goBack()

    await expect(page).toHaveURL(LIST_URL)
    await expect.poll(() => savedPrices).toEqual([33])
    await openDraft(page, '33,00')
    await showPrice(page)
    await attach(page, testInfo, 'invoice-draft-leave-browser-back-saved-de-375')
  })

  test('the menu link to the sales invoices saves the new price', async ({ page }, testInfo) => {
    const savedPrices = await setUp(page, 1280)
    await openDraft(page)

    await priceField(page).fill('33')
    await page.locator('a[href="/sales/invoices"]').first().click()

    await expect(page).toHaveURL(LIST_URL)
    await expect.poll(() => savedPrices).toEqual([33])
    await openDraft(page, '33,00')
    await showPrice(page)
    await attach(page, testInfo, 'invoice-draft-leave-menu-saved-de-1280')
  })

  test('invalid input is not saved and is reported on leave', async ({ page }, testInfo) => {
    const savedPrices = await setUp(page, 375)
    await openDraft(page)

    await page.locator('#line-0-quantity').fill('-2')
    await backToOrder(page).click()

    await expect(page.getByText(deCommon.documentSave.leaveInvalid)).toBeVisible()
    expect(savedPrices).toEqual([])
    await waitForToast(page)
    await attach(page, testInfo, 'invoice-draft-leave-invalid-de-375')
  })

  test('a failed save is reported with a link back to the draft', async ({ page }, testInfo) => {
    await setUp(page, 375, 500)
    await openDraft(page)

    await priceField(page).fill('33')
    await backToOrder(page).click()

    await expect(page.getByText(deCommon.documentSave.leaveError)).toBeVisible()
    await waitForToast(page)
    await attach(page, testInfo, 'invoice-draft-leave-save-failed-de-375')
    const touchTarget = await page.locator('[data-sonner-toast] [data-close-button]').evaluate((button) => {
      const area = getComputedStyle(button, '::after')
      return { width: parseFloat(area.width), height: parseFloat(area.height) }
    })
    expect(touchTarget.width).toBeGreaterThanOrEqual(44)
    expect(touchTarget.height).toBeGreaterThanOrEqual(44)
    await page.getByRole('button', { name: deCommon.documentSave.leaveBack }).click()
    await expect(page).toHaveURL(new RegExp(`${EDIT_PATH}$`))
  })

  test('closing the tab with an unsaved change asks first', async ({ page }) => {
    await setUp(page, 375)
    await openDraft(page)

    // Invalid input stays unsaved, so the check does not race the debounce.
    await page.locator('#line-0-quantity').fill('-2')
    const dialog = page.waitForEvent('dialog')
    await page.close({ runBeforeUnload: true })

    expect((await dialog).type()).toBe('beforeunload')
  })
})
