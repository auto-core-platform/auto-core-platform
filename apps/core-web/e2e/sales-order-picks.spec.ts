import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { elementsPastTheScreen, pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import { openLineMenu, openOrderMenu, removeLine } from './utils/sales-order-more-menu'
import { mockSalesOrderSurroundings } from './utils/mock-sales-order-surroundings'

const SIZES = [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
] as const
const LOCALES = [
  { language: 'de', sales: deSales },
  { language: 'en', sales: enSales },
] as const

const ORDER_ID = 'so-picks'

test.beforeEach(({ page }) => mockSalesOrderSurroundings(page))

/** One version for the whole run: the stored order only changes when something saves it. */
const LOADED_AT = new Date().toISOString()

function pickedOrder(picked: { brake: string; wiper: string }) {
  return {
    ...createMockSalesOrder({
      updatedAt: LOADED_AT, id: ORDER_ID, order_number: 'SO-2026-1001', status: 'CONFIRMED', total_amount: '35.00' }),
    notes: null,
    items: [
      {
        id: 'line-brake',
        description: 'Brake pad',
        quantity: '3',
        picked_quantity: picked.brake,
        unit_price: '10.00',
        total: '30.00',
        tax_rate: 20,
        catalog_item_id: 'cat-line-brake',
        catalog_item: { sku: 'BP-1' },
      },
      {
        id: 'line-wiper',
        description: 'Wiper',
        quantity: '1',
        picked_quantity: picked.wiper,
        unit_price: '5.00',
        total: '5.00',
        tax_rate: 20,
        catalog_item_id: 'cat-line-wiper',
        catalog_item: { sku: 'WP-1' },
      },
    ],
  }
}

async function setSession(page: Page, language: 'de' | 'en', role = 'SALES') {
  await page.addInitScript(
    ({ language: lang, role: activeRole }) => {
      window.localStorage.setItem('acp:ui-language', lang)
      window.localStorage.setItem('e2e-active-role', activeRole)
    },
    { language, role },
  )
}

/** Serves the order and records the release calls; a release clears the picked quantities like the API. */
async function mockOrder(page: Page, initial: { brake: string; wiper: string }) {
  let picked = { ...initial }
  const releases: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) =>
    route.fulfill({ json: pickedOrder(picked) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/release-picks`), async (route) => {
    const body = route.request().postDataJSON() as { item_id?: string }
    releases.push(body)
    if (!body.item_id) picked = { brake: '0', wiper: '0' }
    else if (body.item_id === 'line-brake') picked = { ...picked, brake: '0' }
    else picked = { ...picked, wiper: '0' }
    await route.fulfill({ status: 201, json: { released_quantity: '2.000' } })
  })
  return releases
}

/** "Stand" of a line: how much of it is set aside, nothing yet, or all of it. */
function stateOf(sales: typeof deSales, picked: number, quantity: number) {
  const texts = sales.orders.detail.lineState
  if (picked === 0) return texts.waiting
  return picked >= quantity ? texts.ready : texts.partly.replace('{{picked}}', String(picked)).replace('{{quantity}}', String(quantity))
}

for (const { name, width, height } of SIZES) {
  for (const { language, sales } of LOCALES) {
    test(`WHEN the sales order is viewed at ${name} px (${language}) THEN the column "Stand" fits`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      await setSession(page, language)
      await mockOrder(page, { brake: '2', wiper: '0' })

      await page.goto(`/sales-orders/${ORDER_ID}`)

      // Column header in the table layout, label above the value in the card layout.
      await expect(page.getByText(sales.orders.detail.columns.state, { exact: true }).locator('visible=true').first()).toBeVisible()
      await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(sales, 2, 3))
      await expect(page.getByTestId('sales-order-line-state-line-wiper')).toHaveText(stateOf(sales, 0, 1))
      expect(await pageOverflow(page)).toBe(0)
      expect(await elementsPastTheScreen(page)).toEqual([])

      // Putting one line back stands in its menu, only while something is set aside.
      const lineReset = (await openLineMenu(page, 'Brake pad', sales)).getByRole('menuitem', { name: sales.orders.detail.releaseLinePicks })
      await expect.poll(heightOf(lineReset)).toBeGreaterThanOrEqual(width < 640 ? 44 : 32)
      await page.keyboard.press('Escape')
      const wiper = await openLineMenu(page, 'Wiper', sales)
      await expect(wiper.getByRole('menuitem', { name: sales.orders.detail.releaseLinePicks })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      const menuReset = (await openOrderMenu(page, sales)).getByRole('menuitem', { name: sales.orders.detail.releasePicks })
      await expect.poll(async () => Math.round((await menuReset.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await page.keyboard.press('Escape')

      await page.getByTestId('sales-order-line-state-line-brake').scrollIntoViewIfNeeded()
      await testInfo.attach(`sales-order-picked-column-${language}-${name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN "${sales.orders.detail.releasePicks}" runs at ${name} px (${language}) THEN every line shows 0 picked`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      await setSession(page, language)
      const releases = await mockOrder(page, { brake: '2', wiper: '1' })

      await page.goto(`/sales-orders/${ORDER_ID}`)
      await (await openOrderMenu(page, sales)).getByRole('menuitem', { name: sales.orders.detail.releasePicks }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText(sales.orders.detail.releasePicksConfirm)
      await dialog.getByRole('button', { name: sales.orders.detail.releasePicks }).click()

      await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(sales, 0, 3))
      await expect(page.getByTestId('sales-order-line-state-line-wiper')).toHaveText(stateOf(sales, 0, 1))
      expect(releases).toEqual([{}])
      // It was the only step in "⋯": the button goes with it.
      await expect(page.getByRole('button', { name: sales.orders.detail.moreActions, exact: true })).toHaveCount(0)
      expect(await pageOverflow(page)).toBe(0)

      await page.getByTestId('sales-order-line-state-line-brake').scrollIntoViewIfNeeded()
      await testInfo.attach(`sales-order-picking-reset-${language}-${name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
}

test('WHEN one line is reset THEN only that line drops to 0 picked', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  const releases = await mockOrder(page, { brake: '2', wiper: '1' })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await (await openLineMenu(page, 'Brake pad')).getByRole('menuitem', { name: deSales.orders.detail.releaseLinePicks }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: deSales.orders.detail.releasePicks })
    .click()

  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 0, 3))
  await expect(page.getByTestId('sales-order-line-state-line-wiper')).toHaveText(stateOf(deSales, 1, 1))
  expect(releases).toEqual([{ item_id: 'line-brake' }])
  await page.getByTestId('sales-order-line-state-line-brake').scrollIntoViewIfNeeded()
  await testInfo.attach('sales-order-line-picking-reset-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN Cmd+K opens on a picked sales order THEN "Kommissionierung zurücksetzen" runs from the palette', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de')
  const releases = await mockOrder(page, { brake: '2', wiper: '0' })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 2, 3))
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option').and(page.locator('[data-action-id="salesOrder.releasePicks"]')).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: deSales.orders.detail.releasePicks })
    .click()

  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 0, 3))
  expect(releases).toEqual([{}])
  await testInfo.attach('sales-order-reset-from-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member is a mechanic THEN the office area, and with it the reset, is closed', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de', 'TECH')
  await mockOrder(page, { brake: '2', wiper: '0' })

  await page.goto(`/sales-orders/${ORDER_ID}`)

  await expect(page.getByRole('heading', { name: 'Bürozugang eingeschränkt' })).toBeVisible()
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveCount(0)
  await expect(page.getByRole('button', { name: deSales.orders.detail.releasePicks })).toHaveCount(0)
  await testInfo.attach('sales-order-no-reset-tech-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the member is in accounting THEN the loaded order offers no reset action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await setSession(page, 'de', 'ACCOUNTING')
  await mockOrder(page, { brake: '2', wiper: '0' })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  // The order is rendered before the absence of the buttons means anything.
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 2, 3))

  // No menu at all: nothing in it is allowed for accounting.
  await expect(page.getByRole('button', { name: deSales.orders.detail.moreActions, exact: true })).toHaveCount(0)
  await expect(page.locator('[data-action-id="salesOrder.releasePicks"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: deSales.orders.detail.releaseLinePicks })).toHaveCount(0)
  await testInfo.attach('sales-order-no-reset-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the quantity of a picked line is reduced THEN the picked value follows the server', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  await mockOrder(page, { brake: '2', wiper: '0' })
  const patches: Array<{ items: Array<Record<string, unknown>> }> = []
  // The API gives picks back on a reduction: 3 ordered / 2 picked -> 1 ordered / 1 picked.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON())
      await route.fulfill({ json: { ...pickedOrder({ brake: '1', wiper: '0' }) } })
      return
    }
    await route.fulfill({ json: pickedOrder(patches.length ? { brake: '1', wiper: '0' } : { brake: '2', wiper: '0' }) })
  })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 2, 3))

  const saved = page.waitForResponse((res) => res.request().method() === 'PATCH')
  await page.locator('input[inputmode="decimal"]').first().fill('1')
  await saved

  expect(patches[0].items[0]).toMatchObject({ id: 'line-brake', quantity: 1 })
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 1, 1))
  // Screenshot the card itself: the fixed bottom navigation would cover the row in a viewport shot.
  const card = page.locator('div.rounded-xl').filter({ has: page.getByRole('table') })
  await card.scrollIntoViewIfNeeded()
  await expect(card.locator('input[inputmode="decimal"]').first()).toHaveValue('1')
  await testInfo.attach('sales-order-picked-after-quantity-reduced-de-375', {
    body: await card.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN one line and then "Alles bereitgelegt" are clicked without a scanner THEN every line shows its ordered quantity', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  let picked = { brake: '1', wiper: '0' }
  const picks: unknown[] = []
  const stored = () => {
    return pickedOrder(picked)
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) =>
    route.fulfill({ json: stored() }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/picks`), async (route) => {
    const body = route.request().postDataJSON() as { item_id?: string }
    picks.push(body)
    picked = body.item_id === 'line-brake' ? { ...picked, brake: '3' } : { brake: '3', wiper: '1' }
    await route.fulfill({ status: 204 })
  })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  const lineButtons = page.getByRole('button', { name: deSales.orders.detail.pickLine, exact: true })
  await expect(lineButtons).toHaveCount(2)
  for (const button of [lineButtons.first(), page.getByRole('button', { name: deSales.orders.detail.pickAll })]) {
    await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  }
  expect(await pageOverflow(page)).toBe(0)
  expect(await elementsPastTheScreen(page)).toEqual([])

  await lineButtons.first().click()
  await expect(page.getByTestId('sales-order-line-state-line-brake')).toHaveText(stateOf(deSales, 3, 3))
  await page.getByRole('button', { name: deSales.orders.detail.pickAll }).click()
  await expect(page.getByTestId('sales-order-line-state-line-wiper')).toHaveText(stateOf(deSales, 1, 1))
  await expect(lineButtons).toHaveCount(0)
  expect(picks).toEqual([{ item_id: 'line-brake' }, {}])
  await page.getByTestId('sales-order-line-state-line-brake').scrollIntoViewIfNeeded()
  await testInfo.attach('sales-order-all-picked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a picked line is removed THEN the page asks first that the parts go back to the bin', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  await mockOrder(page, { brake: '2', wiper: '0' })

  await page.goto(`/sales-orders/${ORDER_ID}`)
  await removeLine(page, 'Brake pad')

  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(deSales.orders.detail.removePickedHint.replace('{{quantity}}', '2'))
  const confirm = dialog.getByRole('button', { name: deSales.orders.detail.removePickedConfirm })
  await expect.poll(heightOf(confirm)).toBeGreaterThanOrEqual(44)
  expect(await pageOverflow(page)).toBe(0)
  await testInfo.attach('sales-order-remove-picked-line-dialog-de-375', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
})
