import { test, expect, type Page } from '@playwright/test'
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { DE_INVENTORY_TRANSACTION } from './helpers/de-enums'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { pageOverflow } from './utils/phone-layout'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const ITEM_ID = 'ca741728-ea90-55d8-a2e3-91ee29520c58'
const BIN_ID = 'bin-demo-1'
const DE_LABEL_PRINT = DE_INVENTORY.labels.print
const DE_ENUMS_SHRINKAGE = 'Schwund/Diebstahl'

test.describe('Inventory item detail — receive flow (mocked)', () => {
  test('receive stock then shows a purchase receipt ledger row', { tag: ['@golden-stock'] }, async ({ page }) => {
    const item = createMockInventoryItem({
      id: ITEM_ID,
      sku: 'FILTER-DEMO-01',
      name: 'Demo oil filter',
      quantity_available: 0,
      status: 'OUT_OF_STOCK',
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'admin-user', email: 'admin@example.invalid' },
          tenant: { id: 'tenant-demo', name: 'Demo tenant' },
          activeRole: 'ADMIN',
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([item])),
        })
        return
      }
      await route.continue()
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...item, cost_price: 4.5 }),
        })
        return
      }
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) })
        return
      }
      await route.continue()
    })

    let historyBody = [] as Array<Record<string, unknown>>

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(inventoryHistoryPage(historyBody)),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: BIN_ID,
            name: 'Demo bin A1',
            code: 'BIN-A1',
            type: 'bin',
          },
        ]),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), async (route) => {
      historyBody = [
        {
          id: 'tx-1',
          quantity: '2',
          type: 'PURCHASE_RECEIPT',
          reference_id: 'manual-receipt',
          cost_basis: '4.5',
          createdAt: new Date().toISOString(),
          item: { sku: item.sku, name: item.name },
          location: { name: 'Demo bin A1' },
        },
      ]
      await route.fulfill({ status: 204, body: '' })
    })

    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
    await page.getByRole('combobox').click()
    await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
    await page.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('2')
    await page.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click()

    await expect(page.getByRole('cell', { name: DE_INVENTORY_TRANSACTION.PURCHASE_RECEIPT })).toBeVisible()
    await expect(page.getByRole('cell', { name: '+2' })).toBeVisible()
  })

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 800 } })

    test('AUT-3144: WHEN stock is received THEN the success message opens a label dialog with the booked quantity', async ({ page }, testInfo) => {
      const name = 'Demo oil filter with a very long article name for passenger cars and light commercial vehicles, front axle, set of two'
      const item = createMockInventoryItem({ id: ITEM_ID, sku: 'FILTER-DEMO-01', name })
      const errors = trackErrors(page)
      await mockLedgerSideRequests(page, item)
      const answers: Array<[string, object]> = [
        ['/api/auth/session', { user: { id: 'admin-user' }, tenant: { id: 'tenant-demo', name: 'Demo tenant' }, activeRole: 'ADMIN' }],
        [`/api/inventory/${ITEM_ID}`, item],
        [`/api/inventory/${ITEM_ID}/history`, inventoryHistoryPage([])],
        [`/api/inventory/${ITEM_ID}/adjustment-valuation`, { unitCost: null, valueSource: 'AVG', canOverrideValue: false }],
        ['/api/inventory/locations', [{ id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' }]],
      ]
      for (const [path, json] of answers) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }))
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), (route) =>
        route.fulfill({ status: 204, body: '' }),
      )
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)

      await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
      await page.getByRole('combobox').click()
      await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
      await page.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('3')
      await page.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click()
      await page.locator('[data-sonner-toast]').getByRole('button', { name: DE_LABEL_PRINT }).click()

      const dialog = page.getByRole('dialog', { name: DE_LABEL_PRINT })
      await expect(dialog.getByRole('textbox')).toHaveValue('3')
      await expect(dialog.getByRole('combobox')).toContainText('BIN-A1')
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach('inventory-part-label-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

      // On paper only the labels remain: one A6 page per label, with a barcode.
      await page.emulateMedia({ media: 'print' })
      await expect(dialog).toBeHidden()
      const labels = page.locator('.stock-label')
      await expect(labels).toHaveCount(3)
      // Nothing is cut off: the barcode is the last line of a label with hidden overflow.
      expect(await labels.evaluateAll((all) => all.map((label) => label.scrollHeight - label.clientHeight))).toEqual([0, 0, 0])
      const barcode = page.locator('.stock-label svg').first()
      await expect(barcode).toBeVisible()
      await expect.poll(async () => Math.round((await barcode.boundingBox())?.width ?? 0)).toBeGreaterThan(300)
      await testInfo.attach('inventory-part-label-print-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      // One page per label, 105 x 148 mm = 298 x 420 pt.
      const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
      expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(3)
      const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
      expect(boxes.length).toBeGreaterThan(0)
      for (const [, width, height] of boxes) {
        expect(Math.abs(Number(width) - 298)).toBeLessThanOrEqual(1)
        expect(Math.abs(Number(height) - 420)).toBeLessThanOrEqual(1)
      }
      expect(errors).toEqual([])
    })
  })
})

/** The mocked 400 itself shows up as a response and as the browser's resource console line. */
const isExpected400 = (entry: string) => /^400: |^console: Failed to load resource.*400/.test(entry)
/** Answers the side requests of the ledger page so error tracking sees only the mocked 400. */
async function mockLedgerSideRequests(page: Page, item: ReturnType<typeof createMockInventoryItem>) {
  await mockInventoryPageChrome(page)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) =>
    route.fulfill({ json: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) =>
    route.fulfill({ json: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([item]) }),
  )
}
const WHOLE_NUMBER_ERROR = 'Nur ganze Stückzahlen möglich.'

for (const width of [375]) {
  test.describe(`Receive fractional piece quantity at ${width}px (AUT-1467, mocked)`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('shows the whole-number error at the quantity field', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 17 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: 'admin-user', email: 'admin@example.invalid' },
            tenant: { id: 'tenant-demo', name: 'Demo tenant' },
            activeRole: 'ADMIN',
          }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...item, cost_price: 4.5 }) })
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(inventoryHistoryPage([])) })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' }]),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ unitCost: null, valueSource: null, canOverrideValue: false }),
        })
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), async (route) => {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            code: 'STOCK_QUANTITY_NOT_WHOLE',
            message: 'This item is counted in pieces; enter a whole number.',
          }),
        })
      })

      await mockLedgerSideRequests(page, item)
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
      await page.waitForLoadState('networkidle')
      await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
      await page.getByRole('combobox').click()
      await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
      await page.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('0.5')
      await page.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('alert')).toHaveText(WHOLE_NUMBER_ERROR)
      expect(await pageOverflow(page)).toBe(0)
      expect(errors.filter((entry) => !isExpected400(entry))).toEqual([])
      expect(errors.filter((entry) => entry.startsWith('400: '))).toHaveLength(1)
      await testInfo.attach(`receive-fraction-piece-error-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Inventory stock adjustments and Bestandsbuch (AUT-1048, mocked)', () => {
  async function setupLedgerMocks(page: Parameters<typeof test>[1] extends never ? never : import('@playwright/test').Page, opts: { canOverrideValue: boolean }) {
    const item = createMockInventoryItem({
      id: ITEM_ID,
      sku: 'FILTER-DEMO-01',
      name: 'Demo oil filter',
      quantity_available: 4,
      status: 'IN_STOCK',
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'admin-user', email: 'admin@example.invalid' },
          tenant: { id: 'tenant-demo', name: 'Demo tenant' },
          activeRole: 'ADMIN',
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...item, cost_price: 4.5 }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' }]),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          unitCost: '12.3456',
          valueSource: 'AVG',
          canOverrideValue: opts.canOverrideValue,
        }),
      })
    })

    const historyBody: Array<Record<string, unknown>> = [
      {
        id: 'tx-receipt',
        quantity: '4',
        type: 'PURCHASE_RECEIPT',
        reference_id: 'manual-receipt',
        cost_basis: '12.3456',
        extended_value: '49.38',
        createdAt: '2026-11-20T10:00:00.000Z',
        item: { sku: item.sku, name: item.name },
        location: { name: 'Demo bin A1' },
      },
      {
        id: 'tx-adj-1',
        quantity: '-2',
        type: 'ADJUSTMENT',
        reference_id: 'manual-adjustment',
        cost_basis: '12.3456',
        extended_value: '-24.69',
        reason: 'BREAKAGE',
        note: 'Lagerbruch',
        value_source: 'AVG',
        createdAt: '2026-11-21T10:00:00.000Z',
        item: { sku: item.sku, name: item.name },
        location: { name: 'Demo bin A1' },
      },
    ]

    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(inventoryHistoryPage(historyBody)),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/transactions/tx-adj-1/reverse'), async (route) => {
      historyBody[1] = { ...historyBody[1], reversed_by_transaction_id: 'tx-rev-1' }
      const reversal = {
        id: 'tx-rev-1',
        quantity: '2',
        type: 'ADJUSTMENT',
        reference_id: 'manual-adjustment-reversal',
        cost_basis: '12.3456',
        extended_value: '24.69',
        reason: 'BREAKAGE',
        note: 'Lagerbruch',
        value_source: 'AVG',
        reversal_of_transaction_id: 'tx-adj-1',
        createdAt: '2026-11-22T10:00:00.000Z',
        item: { sku: item.sku, name: item.name },
        location: { name: 'Demo bin A1' },
      }
      historyBody.unshift(reversal)
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(reversal),
      })
    })

    return item
  }

  test('Scenario 1 & 7: adjust dialog shows auto value preview and hides override without permission', async ({ page }, testInfo) => {
    const item = await setupLedgerMocks(page, { canOverrideValue: false })
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click()
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
    await page.getByLabel(DE_INVENTORY.dialogs.adjustStock.signedQuantity).fill('2')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/12,3456/)).toBeVisible()
    await expect(dialog.getByText(/24,69/)).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: DE_INVENTORY.dialogs.adjustStock.overrideToggle })).toHaveCount(0)

    await testInfo.attach('stock-adjust-dialog-no-override-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('Scenario 12 & Anti-criterion 6: Bestandsbuch shows Kosten, signed Wert, Grund, and Gegenbuchung at desktop and 375px', async ({ page }, testInfo) => {
    const item = await setupLedgerMocks(page, { canOverrideValue: true })
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.waitForLoadState('networkidle')

    const table = page.getByTestId('inventory-ledger-table')
    await expect(table.getByRole('columnheader', { name: DE_INVENTORY.ledger.columns.cost })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: DE_INVENTORY.ledger.columns.value })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: DE_INVENTORY.ledger.columns.reason })).toBeVisible()
    await expect(table.getByText(/Bruch\/Beschädigung — Lagerbruch/)).toBeVisible()

    await table.getByRole('button', { name: DE_INVENTORY.ledger.reverseAction }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_INVENTORY.ledger.reverseAction }).click()

    await expect(table.getByText(DE_INVENTORY.ledger.reversedBadge)).toBeVisible()
    await expect(table.getByText(DE_INVENTORY.ledger.reversalOfBadge).first()).toBeVisible()

    await testInfo.attach('bestandsbuch-valued-correction-reversal-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    const mobileList = page.getByTestId('inventory-ledger-mobile-list')
    await expect(mobileList).toBeVisible()
    await expect(mobileList.getByText(/Bruch\/Beschädigung — Lagerbruch/).first()).toBeVisible()

    await testInfo.attach('bestandsbuch-valued-correction-reversal-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1467: WHEN a piece item gets a fractional correction THEN the field shows the whole-number hint at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const item = await setupLedgerMocks(page, { canOverrideValue: false })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjust`), async (route) => {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'STOCK_QUANTITY_NOT_WHOLE',
          message: 'This item is counted in pieces; enter a whole number.',
        }),
      })
    })
    await mockLedgerSideRequests(page, item)
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
    await dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.signedQuantity).fill('-0.5')
    await dialog.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: DE_ENUMS_SHRINKAGE }).click()
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment }).click()

    await expect(dialog.getByRole('alert')).toHaveText(WHOLE_NUMBER_ERROR)
    expect(await pageOverflow(page)).toBe(0)
    expect(errors.filter((entry) => !isExpected400(entry))).toEqual([])
    await testInfo.attach('adjust-fraction-piece-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-1473: WHEN receiving with unit cost and reference THEN the value is shown before booking and both are sent at 375px', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const item = await setupLedgerMocks(page, { canOverrideValue: false })
    let body: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), async (route) => {
      body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 204, body: '' })
    })
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Demo bin A1' }).click()
    await dialog.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('4')
    await expect(dialog.getByTestId('receive-value-summary')).toContainText(/12,35/)
    await testInfo.attach('receive-dialog-automatic-value-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByLabel(/Einstandspreis/).fill('20')
    await dialog.getByLabel(/Referenz/).fill('LS-17')
    await expect(dialog.getByTestId('receive-value-summary')).toContainText(/80,00/)
    await testInfo.attach('receive-dialog-entered-cost-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click()
    await expect.poll(() => body).toEqual({ locationId: BIN_ID, quantity: 4, unitCost: 20, reference: 'LS-17' })
    expect(await pageOverflow(page)).toBe(0)
  })

  async function openCountDialog(page: import('@playwright/test').Page) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ quantityOnHand: '8', unitCost: '4.5000', valueSource: 'AVG', canOverrideValue: false }),
      })
    })
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=FILTER-DEMO-01`)
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'BIN-A1 — Demo bin A1' }).click()
    await dialog.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: 'Inventurdifferenz' }).click()
    await dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.countedQuantity).fill('6')
    return dialog
  }

  test('AUT-1469: WHEN the counted quantity is entered THEN the dialog shows current stock and difference and books the count at 375px', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupLedgerMocks(page, { canOverrideValue: false })
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjust`), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ status: 204 })
    })
    const dialog = await openCountDialog(page)

    await expect(dialog.getByTestId('adjust-count-summary')).toHaveText(/Aktuell: 8 Stk\. → Gezählt: 6 → Differenz -2/)
    expect(await pageOverflow(page)).toBe(0)
    await testInfo.attach('stock-adjust-count-summary-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment }).click()
    await expect(page.getByText(DE_INVENTORY.dialogs.adjustStock.success)).toBeVisible()
    expect(bodies).toEqual([
      expect.objectContaining({ locationId: BIN_ID, countedQuantity: 6, expectedQuantity: 8, reason: 'INVENTORY_COUNT' }),
    ])
  })
})
