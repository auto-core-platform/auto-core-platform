import { test, expect, type Browser, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { createMockListResponse, createMockSalesOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }

const PHONE = { width: 375, height: 812 }
const ORDER_ID = 'so-two-people'
const conflictText = deSales.orders.detail.conflict
const leaveText = deSales.orders.detail.leave
const TITLE_BY_BERTA = conflictText.titleBy.replace('{{name}}', 'Berta Teiledienst')

type Line = {
  id: string
  catalog_item_id: null
  description: string
  quantity: string
  unit_price: string
  total: string
  tax_rate: string
  picked_quantity: string
}

const line = (id: string, description: string, price: number): Line => ({
  id,
  catalog_item_id: null,
  description,
  quantity: '1',
  unit_price: String(price),
  total: String(price),
  tax_rate: '20',
  picked_quantity: '0',
})

/** One stored order shared by both browsers, with the API's version check. */
function createServer() {
  let version = Date.parse(createMockSalesOrder().updatedAt)
  let items: Line[] = [line('line-1', 'Bremsscheibe', 100)]
  let notes: string | null = null
  let added = 0
  return {
    lines: () => items.map((row) => `${row.description}:${row.unit_price}`),
    order: () => ({
      ...createMockSalesOrder({ id: ORDER_ID, status: 'DRAFT' }),
      items,
      notes,
      total_amount: String(items.reduce((sum, row) => sum + Number(row.total), 0)),
      updatedAt: new Date(version).toISOString(),
    }),
    /** A change by the other person that does not come through a browser of this test. */
    change(next: { items?: Line[]; notes?: string }) {
      items = next.items ?? items
      notes = next.notes ?? notes
      version += 1000
    },
    save(body: { expectedUpdatedAt?: string; items?: Array<Record<string, unknown>>; notes?: string }) {
      if (body.expectedUpdatedAt && body.expectedUpdatedAt !== new Date(version).toISOString()) return false
      this.change({
        items: body.items?.map((row) =>
          line(String(row.id ?? `new-${++added}`), String(row.description), Number(row.unit_price)),
        ),
        notes: body.notes,
      })
      return true
    },
  }
}

type Server = ReturnType<typeof createServer>

/**
 * A browser of one person. `frozen` keeps serving the first answer to GET until that browser tries to save, so the
 * person works on an outdated order however long the steps take.
 */
async function openAs(browser: Browser, server: Server, options: { frozen?: boolean; loseResponse?: boolean } = {}) {
  const context = await browser.newContext({ viewport: PHONE })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    // The expected 409 shows up as a failed resource; other failed requests are collected below.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('response', (res) => {
    if (/\/api\/sales-orders/.test(res.url()) && res.status() >= 400 && res.status() !== 409) {
      errors.push(`${res.status()} ${res.url()}`)
    }
  })
  let snapshot = options.frozen ? server.order() : null
  let lose = options.loseResponse ?? false
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  )
  // AUT-3376: the detail page offers the customer's vehicles.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${server.order().customer.id}`), (route) =>
    route.fulfill({ json: server.order().customer }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/parts`), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.fulfill({ json: snapshot ?? server.order() })
      return
    }
    snapshot = null
    if (server.save(route.request().postDataJSON())) {
      // Stored, but the answer never reaches the browser.
      if (lose) {
        lose = false
        await route.abort('connectionreset')
        return
      }
      await route.fulfill({ json: server.order() })
      return
    }
    await route.fulfill({
      status: 409,
      json: { statusCode: 409, code: 'SALES_ORDER_STALE', message: 'stale', changedBy: 'Berta Teiledienst' },
    })
  })
  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(description(page, 0)).toHaveValue('Bremsscheibe')
  return { page, context, errors }
}

const description = (page: Page, row: number) => page.locator('textarea[id$="-description"]').nth(row)
/** The price field of a line. */
const price = (page: Page, row: number) => page.locator(`#line-${row}-price`)

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe('Two people in the same sales order (AUT-3355)', () => {
  test('a stale save is rejected, both lines and the own price stay, then both are saved', async ({ browser }, testInfo) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    const berta = await openAs(browser, server)

    // Berta changes the description of the line in her browser and adds a part.
    await description(berta.page, 0).fill('Bremsscheibe vorne')
    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe vorne:100'])
    server.change({ items: [line('line-1', 'Bremsscheibe vorne', 100), line('line-2', 'BMW Filter', 12)] })

    // Anna, still on the old order, changes the price.
    await price(anna.page, 0).fill('90')

    const notice = anna.page.getByTestId('sales-order-conflict')
    await expect(notice.getByRole('heading', { name: TITLE_BY_BERTA })).toBeVisible()
    await expect(description(anna.page, 0)).toHaveValue('Bremsscheibe vorne')
    await expect(description(anna.page, 1)).toHaveValue('BMW Filter')
    await expect(price(anna.page, 0)).toHaveValue('90')
    await expect(price(anna.page, 0)).toBeFocused()
    await expect(anna.page.getByText(deErrors.codes.SALES_ORDER_STALE).first()).toBeVisible()
    expect(server.lines()).toEqual(['Bremsscheibe vorne:100', 'BMW Filter:12'])
    const save = notice.getByRole('button', { name: conflictText.save })
    await expect.poll(heightOf(save)).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(anna.page)).toBeLessThanOrEqual(0)
    await attach(anna.page, testInfo, 'sales-order-conflict-merged-de-375')

    await save.click()
    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe vorne:90', 'BMW Filter:12'])
    await expect(notice).toBeHidden()
    await attach(anna.page, testInfo, 'sales-order-conflict-saved-de-375')

    expect([...anna.errors, ...berta.errors]).toEqual([])
    await anna.context.close()
    await berta.context.close()
  })

  test('both changed the same price: the other value is named before anything is overwritten', async ({ browser }, testInfo) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    server.change({ items: [line('line-1', 'Bremsscheibe', 111)] })

    await price(anna.page, 0).fill('90')

    const notice = anna.page.getByTestId('sales-order-conflict')
    await expect(notice.getByRole('listitem')).toContainText(`Bremsscheibe: dort ${conflictText.fields.price}`)
    await expect(notice.getByRole('listitem')).toContainText('111')
    await expect(price(anna.page, 0)).toHaveValue('90')
    expect(server.lines()).toEqual(['Bremsscheibe:111'])
    await attach(anna.page, testInfo, 'sales-order-conflict-same-price-de-375')

    expect(anna.errors).toEqual([])
    await anna.context.close()
  })

  test('changes of the other person appear without reload while nothing is unsaved', async ({ browser }, testInfo) => {
    const server = createServer()
    const anna = await openAs(browser, server)
    const berta = await openAs(browser, server)

    await price(berta.page, 0).fill('120')
    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe:120'])

    await expect(price(anna.page, 0)).toHaveValue('120,00', { timeout: 20_000 })
    await expect(anna.page.getByTestId('sales-order-conflict')).toHaveCount(0)
    await attach(anna.page, testInfo, 'sales-order-live-update-de-375')

    expect([...anna.errors, ...berta.errors]).toEqual([])
    await anna.context.close()
    await berta.context.close()
  })

  test('a change of the notes only does not block the own line save', async ({ browser }) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    server.change({ notes: 'Kunde wartet' })

    await price(anna.page, 0).fill('90')

    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe:90'])
    await expect(anna.page.getByTestId('sales-order-conflict')).toHaveCount(0)
    expect(anna.errors).toEqual([])
    await anna.context.close()
  })

  test('typing goes on in the same field after the conflict appeared', async ({ browser }) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    server.change({ items: [line('line-1', 'Bremsscheibe', 111)] })

    await price(anna.page, 0).fill('9')
    await expect(anna.page.getByTestId('sales-order-conflict')).toBeVisible()
    await anna.page.keyboard.type('5')

    await expect(price(anna.page, 0)).toHaveValue('95')
    expect(server.lines()).toEqual(['Bremsscheibe:111'])
    expect(anna.errors).toEqual([])
    await anna.context.close()
  })

  test('leaving with an open conflict asks first and keeps the entry on "stay"', async ({ browser }, testInfo) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    server.change({ items: [line('line-1', 'Bremsscheibe', 111)] })
    await price(anna.page, 0).fill('90')
    await expect(anna.page.getByTestId('sales-order-conflict')).toBeVisible()

    await anna.page.getByRole('link', { name: deSales.orders.detail.backAria }).click()
    const dialog = anna.page.getByRole('alertdialog')
    await expect(dialog.getByRole('heading', { name: leaveText.title })).toBeVisible()
    await attach(anna.page, testInfo, 'sales-order-leave-conflict-de-375')
    await dialog.getByRole('button', { name: leaveText.stay }).click()

    await expect(anna.page).toHaveURL(new RegExp(ORDER_ID))
    await expect(price(anna.page, 0)).toHaveValue('90,00')
    expect(server.lines()).toEqual(['Bremsscheibe:111'])
    expect(anna.errors).toEqual([])
    await anna.context.close()
  })

  test('leaving right after an edit on a stale version holds the navigation and asks', async ({ browser }) => {
    const server = createServer()
    const anna = await openAs(browser, server, { frozen: true })
    server.change({ items: [line('line-1', 'Bremsscheibe', 111)] })

    await price(anna.page, 0).fill('90')
    await anna.page.getByRole('link', { name: deSales.orders.detail.backAria }).click()

    const dialog = anna.page.getByRole('alertdialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: leaveText.stay }).click()
    await expect(anna.page.getByTestId('sales-order-conflict')).toBeVisible()
    await expect(price(anna.page, 0)).toHaveValue('90,00')
    expect(server.lines()).toEqual(['Bremsscheibe:111'])
    await anna.context.close()
  })

  test('an own save whose response was lost does not add the new line twice', async ({ browser }) => {
    const server = createServer()
    const anna = await openAs(browser, server, { loseResponse: true })

    await anna.page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await anna.page.getByPlaceholder(deSales.orders.create.searchPartsBySku).fill('BMW Filter')
    await anna.page.getByRole('option', { name: deSales.orders.create.freeLineNamed.replace('{{text}}', 'BMW Filter') }).click()
    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe:100', 'BMW Filter:0'])
    await price(anna.page, 1).fill('12')

    await expect.poll(() => server.lines()).toEqual(['Bremsscheibe:100', 'BMW Filter:12'])
    await expect(anna.page.getByTestId('sales-order-conflict')).toHaveCount(0)
    await expect(description(anna.page, 1)).toHaveValue('BMW Filter')
    await expect(anna.page.locator('textarea[id$="-description"]')).toHaveCount(2)
    await anna.context.close()
  })
})
