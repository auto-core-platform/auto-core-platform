import { test, expect, type Page } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { DE_INVENTORY } from './helpers/de-inventory'
import { DE_COMMON } from './helpers/de-common'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockCursorList } from './utils/cursor-list-mock'
import { pageOverflow } from './utils/phone-layout'

// AUT-2560: quantity validation in the stock dialogs is visible, German and never a browser bubble.
const reasons = deInventory.quantityField
const ITEM_ID = 'ca741728-ea90-55d8-a2e3-91ee29520c58'
const BIN_ID = 'bin-demo-1'
const SIZES = [
  { name: '375', width: 375, height: 812, phone: true },
  { name: '1280', width: 1280, height: 800, phone: false },
]
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function expectBlocked(page: Page, button: ReturnType<Page['getByRole']>, reason: string) {
  await expect(button).toBeDisabled()
  await expect(page.getByTestId('disabled-reason')).toHaveText(reason)
  await expect(button).toHaveAccessibleDescription(reason)
}

async function openLedger(page: Page, unit: string) {
  const item = { ...createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 17 }), unit }
  await mockInventoryPageChrome(page)
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({ user: { id: 'admin-user', email: 'admin@example.invalid' }, tenant: { id: 'tenant-demo', name: 'Demo tenant' }, activeRole: 'ADMIN' })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill(json({ ...item, cost_price: 4.5 })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill(json(inventoryHistoryPage([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill(json([{ id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' }])),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), (route) =>
    route.fulfill(json({ unitCost: null, valueSource: null, canOverrideValue: false })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([item]))))
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
  await page.waitForLoadState('networkidle')
}

async function openReceive(page: Page, unit: string) {
  await openLedger(page, unit)
  await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
  return page.getByRole('dialog')
}

/** The required marker is drawn by CSS (`::after`), so read it from the computed style. */
async function expectStar(label: ReturnType<Page['locator']>) {
  const content = await label.evaluate((element) => getComputedStyle(element, '::after').content)
  expect(content).toContain('*')
}

for (const size of SIZES) {
  test.describe(`Einbuchen quantity validation at ${size.name}px (AUT-2560)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN the quantity is empty, 0 or -3 THEN the button is disabled with the German reason and no browser bubble shows', async ({ page }, testInfo) => {
      const dialog = await openReceive(page, 'l')
      const quantity = dialog.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity })
      const submit = dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true })

      await expect(quantity).toHaveAttribute('aria-required', 'true')
      await expectStar(dialog.locator('label[for="receive-quantity"]'))
      await expectStar(dialog.getByText(DE_INVENTORY.dialogs.receiveStock.storageBin, { exact: true }))
      expect(await dialog.locator('form').evaluate((form: HTMLFormElement) => form.noValidate)).toBe(true)
      await expectBlocked(page, submit, reasons.required)
      await testInfo.attach(`einbuchen-empty-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('0')
      await expectBlocked(page, submit, reasons.notPositive)
      await testInfo.attach(`einbuchen-zero-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('-3')
      await expectBlocked(page, submit, reasons.notPositive)
      expect(await quantity.evaluate((input: HTMLInputElement) => input.validationMessage)).toBe('')
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`einbuchen-negative-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('1,5')
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await expect(submit).toBeEnabled()
    })

    test('WHEN a piece item gets 0,5 THEN the button is disabled with "Nur ganze Stück" under it', async ({ page }, testInfo) => {
      const dialog = await openReceive(page, 'pcs')
      await dialog.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('0,5')
      await expectBlocked(page, dialog.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }), reasons.notWhole)
      await testInfo.attach(`einbuchen-piece-fraction-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

const move = DE_INVENTORY.moveStock
for (const size of SIZES) {
  test.describe(`Umlagern quantity validation at ${size.name}px (AUT-2560)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN the quantity is empty or -1 THEN Umlagern is disabled with the reason under the button', async ({ page }, testInfo) => {
      const rows = [{ ...createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', sku: 'SKU-0001', name: 'Bremsscheibe vorn' }), unit: 'l' }]
      await mockCursorList(page, { path: '/api/inventory', rows })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), (route) => route.fulfill(json(rows[0])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-by-location'), (route) => route.fulfill(json([])))
      await new AutoCorePage(page, 'Artikel').navigate('/inventory')
      const selectRow = DE_COMMON.dataTable.selectRow
      const first = size.phone
        ? page.locator('li[data-table-row="true"]').first().locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) })
        : page.locator('tr[data-table-row="true"]').first().getByRole('checkbox', { name: selectRow })
      await first.click()
      await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: move.action }).click()

      const dialog = page.getByRole('dialog', { name: move.title })
      const submit = dialog.getByRole('button', { name: move.submit })
      expect(await dialog.locator('form').evaluate((form: HTMLFormElement) => form.noValidate)).toBe(true)
      await expectBlocked(page, submit, reasons.required)
      await testInfo.attach(`umlagern-empty-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await expectStar(dialog.locator('label[for="move-from"]'))
      await expectStar(dialog.locator('label[for="move-to"]'))
      await expectStar(dialog.locator('label[for="move-quantity"]'))
      await dialog.getByLabel(move.quantity).fill('0')
      await expectBlocked(page, submit, reasons.notPositive)
      await dialog.getByLabel(move.quantity).fill('-1')
      await expectBlocked(page, submit, reasons.notPositive)
      await testInfo.attach(`umlagern-negative-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

for (const size of SIZES) {
  test.describe(`Umlagern stale message at ${size.name}px (AUT-2682)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN an incomplete form is submitted and then a quantity above the free stock is typed THEN only the excess message stands', async ({ page }, testInfo) => {
      const rows = [{ ...createMockInventoryItem({ id: 'item-0001', sku: 'SKU-0001', name: 'Bremsscheibe vorn' }), unit: 'l' }]
      await mockCursorList(page, { path: '/api/inventory', rows })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-0001'), (route) => route.fulfill(json(rows[0])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
        route.fulfill(json([{ id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' }])),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-0001/stock-by-location'), (route) =>
        route.fulfill(
          json([{ location_id: BIN_ID, location_code: 'BIN-A1', location_name: 'Demo bin A1', quantity_on_hand: 8, quantity_reserved: 0, last_movement_at: null }]),
        ),
      )
      await new AutoCorePage(page, 'Artikel').navigate('/inventory')
      const selectRow = DE_COMMON.dataTable.selectRow
      const first = size.phone
        ? page.locator('li[data-table-row="true"]').first().locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) })
        : page.locator('tr[data-table-row="true"]').first().getByRole('checkbox', { name: selectRow })
      await first.click()
      await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: move.action }).click()

      const dialog = page.getByRole('dialog', { name: move.title })
      const quantity = dialog.getByLabel(move.quantity)
      await quantity.fill('3')
      await dialog.getByRole('button', { name: move.submit }).click()
      await expect(dialog.getByText(move.validation)).toBeVisible()
      await testInfo.attach(`umlagern-incomplete-validation-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('99')
      await expect(dialog.getByText(move.validation)).toHaveCount(0)
      await expect(dialog.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(1)
      await testInfo.attach(`umlagern-excess-only-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

const SITES = [
  { id: 'site-from', code: 'VIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
  { id: 'site-to', code: 'MUC', name: 'München', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
]
for (const size of SIZES) {
  test.describe(`Neue Umlagerung quantity validation at ${size.name}px (AUT-2560)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN a piece part gets 0,5, 0 or -1 THEN Anlegen is disabled with the reason under it', async ({ page }, testInfo) => {
      let posts = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([SITES[1]])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json(SITES)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => {
        if (route.request().method() === 'POST') posts += 1
        return route.fulfill(json([]))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill(json(createMockListResponse([{ ...createMockInventoryItem({ id: 'catalog-1', sku: 'FILTER-01', name: 'Oil Filter' }), unit: 'pcs' }]))),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
      const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
      await corePage.navigate('/stock-transfers')
      await corePage.createButton.click()
      await page.getByLabel(DE_INVENTORY.stockTransfers.create.fromSite).click()
      await page.getByRole('option', { name: /Wien/ }).click()
      await page.getByLabel(DE_INVENTORY.stockTransfers.create.toSite).click()
      await page.getByRole('option', { name: /München/ }).click()
      await page.getByLabel(DE_INVENTORY.stockTransfers.create.addParts).fill('FILTER')
      await page.getByRole('option', { name: 'FILTER-01' }).click()

      const qty = page.getByLabel(deInventory.stockTransfers.create.requestedQtyAria.replace('{{sku}}', 'FILTER-01'))
      const submit = page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest })
      await expect(submit).toBeEnabled()

      await expectStar(page.locator('label[for="transfer-from-site"]'))
      await expectStar(page.locator('label[for="transfer-to-site"]'))
      await expectStar(page.getByText(deInventory.stockTransfers.create.quantity, { exact: true }))
      await qty.fill('')
      await expectBlocked(page, submit, reasons.required)
      await testInfo.attach(`transfer-create-empty-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await qty.fill('0,5')
      await expectBlocked(page, submit, reasons.notWhole)
      await testInfo.attach(`transfer-create-piece-fraction-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await qty.fill('0')
      await expectBlocked(page, submit, reasons.minOne)
      await testInfo.attach(`transfer-create-zero-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await qty.fill('-1')
      await expectBlocked(page, submit, reasons.minOne)
      expect(posts).toBe(0)
    })
  })
}

for (const size of SIZES) {
  test.describe(`Korrigieren and Bearbeiten validation at ${size.name}px (AUT-2560)`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, locale: 'en-US' })

    test('WHEN the correction quantity is empty, 0 or unreadable THEN Korrektur buchen is disabled with the reason under it, and -1 (withdrawal) stays allowed', async ({ page }, testInfo) => {
      await openLedger(page, 'l')
      await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click()
      const dialog = page.getByRole('dialog')
      const quantity = dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.signedQuantity)
      const submit = dialog.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment })

      expect(await dialog.locator('form').evaluate((form: HTMLFormElement) => form.noValidate)).toBe(true)
      await expect(quantity).toHaveAttribute('aria-required', 'true')
      await expectStar(dialog.locator('label[for="adjust-quantity"]'))
      await expectStar(dialog.getByText(DE_INVENTORY.dialogs.adjustStock.storageBin, { exact: true }))
      await expectStar(dialog.getByText(DE_INVENTORY.dialogs.adjustStock.reason, { exact: true }))
      await expectBlocked(page, submit, reasons.required)
      await testInfo.attach(`korrigieren-empty-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('0')
      await expectBlocked(page, submit, reasons.zero)
      await testInfo.attach(`korrigieren-zero-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await quantity.fill('-1')
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await expect(submit).toBeEnabled()
      expect(await quantity.evaluate((input: HTMLInputElement) => input.validationMessage)).toBe('')
      await quantity.fill('x')
      await expectBlocked(page, submit, reasons.unreadable)
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`korrigieren-unreadable-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('AUT-2562: WHEN Korrigieren is open in either mode THEN no help text sits under the quantity field', async ({ page }, testInfo) => {
      await openLedger(page, 'l')
      await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.signedQuantity)).toBeVisible()
      await expect(dialog.getByText(/Negative Werte entfernen Bestand/)).toHaveCount(0)
      await expect(dialog.locator('p.text-muted-foreground').filter({ hasText: /Bestand darf nicht/ })).toHaveCount(0)
      await testInfo.attach(`korrigieren-no-hint-delta-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByText(DE_INVENTORY.dialogs.adjustStock.modeCount, { exact: true }).first().click()
      await expect(dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.countedQuantity)).toBeVisible()
      await expect(dialog.getByText(/Ist-Menge am Lagerplatz/)).toHaveCount(0)
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`korrigieren-no-hint-count-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a price is empty or negative THEN Speichern is disabled with the reason under it and no bubble shows', async ({ page }, testInfo) => {
      await openLedger(page, 'l')
      await page.getByRole('button', { name: DE_INVENTORY.actions.edit }).first().click()
      const dialog = page.getByRole('dialog')
      const retail = dialog.getByLabel(DE_INVENTORY.dialogs.editItem.retailPrice)
      const submit = dialog.getByRole('button', { name: DE_INVENTORY.actions.saveChanges })

      expect(await dialog.locator('form').evaluate((form: HTMLFormElement) => form.noValidate)).toBe(true)
      await expectStar(dialog.locator('label[for="edit-retail"]'))
      await expectStar(dialog.locator('label[for="edit-sku"]'))
      await retail.fill('')
      await expectBlocked(page, submit, deInventory.dialogs.editItem.priceInvalid)
      expect(await retail.evaluate((input: HTMLInputElement) => input.validationMessage)).toBe('')
      await testInfo.attach(`bearbeiten-empty-price-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await retail.fill('-2')
      await expectBlocked(page, submit, deInventory.dialogs.editItem.priceInvalid)
      await testInfo.attach(`bearbeiten-negative-price-reason-de-${size.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await retail.fill('12,5')
      await expect(submit).toBeEnabled()
    })
  })
}
