import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockInventoryItem, createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { mockPartPrices } from './utils/mock-part-prices'

test.beforeEach(({ page }) => mockPartPrices(page))

const PHONE = { width: 375, height: 812 }
const EAN = '4009026100261'

// AUT-3359: order lines ask for the site stock; an empty answer leaves the figures of the part search.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
})

/** `siblings` are further parts whose number contains the searched text. */
async function openSearch(page: Page, { delayMs = 0, siblings = [] as string[], mouse = true } = {}) {
  const customer = createMockCustomer({ id: 'cust-scan-1', first_name: 'Ada', last_name: 'Lovelace' })
  const part = createMockInventoryItem({ id: 'part-scan-1', sku: 'OF-1025-VAL', name: 'Ölfilter Valeo', price: 12.5 })
  const others = siblings.map((sku, index) => createMockInventoryItem({ id: `part-other-${index}`, sku, name: `Teil ${sku}`, price: 8 }))
  const posts: Array<{ items: Array<Record<string, unknown>> }> = []
  const saved = { ...createMockSalesOrder({ id: 'so-scan-1', order_number: 'SO-2026-0900', status: 'DRAFT', customer }), items: [{ id: 'line-1' }] }

  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-scan-1'), (route) => route.fulfill({ json: customer }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([customer]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    const search = new URL(route.request().url()).searchParams.get('search') ?? ''
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    const found = [...others, part].filter((hit) => search === '' || hit.sku.includes(search) || (hit === part && search === EAN))
    await route.fulfill({ json: createMockListResponse(found) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    posts.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: saved })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-scan-1'), (route) => route.fulfill({ json: saved }))

  await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
  if (mouse) {
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
  } else {
    await expect(page.getByRole('combobox').first()).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('option', { name: /Ada Lovelace/i })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
  }
  // Choosing the customer opens the part search (AUT-3383).
  await expect(page.getByPlaceholder(deSales.orders.create.searchPartsBySku)).toBeFocused()
  return { posts }
}

async function scan(page: Page, code: string) {
  await page.keyboard.type(code, { delay: 0 })
  await page.keyboard.press('Enter')
}

test.describe('Sales order part search takes the scanned part (AUT-3352)', () => {
  test.use({ viewport: PHONE })

  for (const { name, code } of [{ name: 'number', code: 'OF-1025-VAL' }, { name: 'ean', code: EAN }]) {
    test(`WHEN a ${name} is scanned and Enter follows at once THEN the part is added with price and stock link`, async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      const server = await openSearch(page, { delayMs: 600 })

      await scan(page, code)

      await expect.poll(() => server.posts.length).toBe(1)
      expect(server.posts[0].items).toHaveLength(1)
      expect(server.posts[0].items[0]).toMatchObject({ catalog_item_id: 'part-scan-1', description: 'Ölfilter Valeo', unit_price: 12.5 })
      await expect(page.locator('#line-0-description')).toHaveValue('Ölfilter Valeo')
      // Tall viewport: the image shows the whole line with part number, stock and price above the bottom navigation.
      await page.setViewportSize({ width: PHONE.width, height: 1400 })
      await expect(page.locator('#line-0-price')).toHaveValue('12,50')
      expect(problems).toEqual([])
      await testInfo.attach(`sales-order-scan-${name}-part-added-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN the number matches nothing THEN Enter marks the free line visibly and only a second Enter adds it', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const server = await openSearch(page, { delayMs: 600 })

    await scan(page, 'XX-404')

    await expect(page.getByText(deSales.orders.create.noParts)).toBeVisible()
    const free = page.getByRole('option', { name: /Freie Position „XX-404“/ })
    await expect(free).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('sales-order-line-sku-0')).toHaveCount(0)
    expect(server.posts).toHaveLength(0)
    await testInfo.attach('sales-order-scan-no-hit-free-line-marked-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('Enter')
    await expect.poll(() => server.posts.length).toBe(1)
    expect(server.posts[0].items[0]).toMatchObject({ description: 'XX-404', unit_price: 0 })
    expect(problems).toEqual([])
  })

  test('WHEN Enter is pressed while the search still runs THEN no free line is added', async ({ page }, testInfo) => {
    const server = await openSearch(page, { delayMs: 4000 })

    await scan(page, 'OF-1025-VAL')

    await expect(page.getByText(deSales.orders.create.searchingParts)).toBeVisible()
    await expect(page.getByRole('option', { selected: true })).toHaveCount(0)
    expect(server.posts).toHaveLength(0)
    await testInfo.attach('sales-order-scan-searching-no-line-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await expect.poll(() => server.posts.length, { timeout: 15000 }).toBe(1)
    expect(server.posts[0].items).toEqual([expect.objectContaining({ catalog_item_id: 'part-scan-1' })])
  })

  test('WHEN Enter follows at once and several parts match THEN none is added until a second Enter', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const server = await openSearch(page, { delayMs: 600, siblings: ['BP-1025-HEL'] })

    await scan(page, '1025')

    await expect(page.getByRole('option', { name: /BP-1025-HEL/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('option', { name: /OF-1025-VAL/ })).toBeVisible()
    await expect(page.getByTestId('sales-order-line-sku-0')).toHaveCount(0)
    expect(server.posts).toHaveLength(0)
    await testInfo.attach('sales-order-scan-several-hits-await-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('Enter')
    await expect.poll(() => server.posts.length).toBe(1)
    expect(server.posts[0].items).toEqual([expect.objectContaining({ catalog_item_id: 'part-other-0' })])
    expect(problems).toEqual([])
  })

  test('WHEN an order is entered with the keyboard only THEN three parts with quantities are saved by "Done"', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const server = await openSearch(page, { siblings: ['BP-1025-HEL', 'LF-7-MAN'], mouse: false })
    const updates: Array<{ items: Array<Record<string, unknown>> }> = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-scan-1'), (route) => {
      if (route.request().method() !== 'GET') updates.push(route.request().postDataJSON())
      return route.fallback()
    })
    const search = page.getByPlaceholder(deSales.orders.create.searchPartsBySku)

    for (const [index, code] of ['OF-1025-VAL', 'BP-1025-HEL', 'LF-7-MAN'].entries()) {
      await expect(search).toBeFocused()
      await scan(page, code)
      await expect(page.locator(`#line-${index}-quantity`)).toBeFocused()
      await page.keyboard.type(String(index + 2))
      await page.keyboard.press('Enter')
    }
    // Scanned once more, the first part raises its line instead of adding one.
    await expect(search).toBeFocused()
    await scan(page, 'OF-1025-VAL')
    await expect(page.locator('#line-0-quantity')).toBeFocused()
    await expect(page.locator('#line-0-quantity')).toHaveValue('3')
    await expect(page.locator('#line-3-quantity')).toHaveCount(0)
    await expect(page.getByText(deSales.orders.create.quantityRaised.replace('{{name}}', 'Ölfilter Valeo').replace('{{quantity}}', '3'))).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').last()).toHaveCSS('opacity', '1')
    await testInfo.attach('sales-order-keyboard-entry-quantity-raised-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    const done = page.getByRole('button', { name: deSales.orders.create.done })
    for (let tabs = 0; tabs < 60 && !(await done.evaluate((el) => el === document.activeElement)); tabs += 1) await page.keyboard.press('Tab')
    await expect(done).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/sales-orders\/so-scan-1$/)
    const sent = [...server.posts, ...updates].at(-1)!
    expect(sent.items.map((item) => [item.catalog_item_id, item.quantity])).toEqual([
      ['part-scan-1', 3],
      ['part-other-0', 3],
      ['part-other-1', 4],
    ])
    expect(problems).toEqual([])
  })

  test('WHEN the old number of the seeded chain is searched THEN the successor shows with stock and price, and the old part stays selectable', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    const server = await openSearch(page)
    const successor = createMockInventoryItem({ id: 'part-new', sku: '06J-115-561-B', name: 'Oil Filter (Current)', price: 18, quantity_available: 25 })
    const old = createMockInventoryItem({ id: 'part-old', sku: '06J-115-403-C', name: 'Oil Filter (Legacy)', price: 15, quantity_available: 2 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([{ ...old, successor_item: successor }]) }),
    )

    await page.getByPlaceholder(deSales.orders.create.searchPartsBySku).fill('06J-115-403-C')

    const replaced = page.getByRole('option', { name: /Ersetzt durch 06J-115-561-B/ })
    await expect(replaced).toContainText('25 verfügbar')
    await expect(replaced).toContainText('18,00')
    await expect(page.getByRole('option', { name: /Altes Teil 06J-115-403-C nehmen/ })).toContainText('2 verfügbar')
    await testInfo.attach('sales-order-part-search-superseded-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await replaced.click()
    await expect.poll(() => server.posts.length).toBe(1)
    expect(server.posts[0].items[0]).toMatchObject({ catalog_item_id: 'part-new', unit_price: 18 })
    expect(problems).toEqual([])
  })
})
