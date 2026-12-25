import { expect, test, type Page } from './fixtures/test'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { pageOverflow } from './utils/phone-layout'
import { draftPurchase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks'
import { deVehicleStock } from '../src/test/de-vehicleStock'

/** AUT-4384: the opening stock of cars, in the import dry run and on the purchase page. */
const texts = deVehicleStock.purchase.opening
const de = deSettings.dataImport

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function openPurchase(page: Page) {
  const sent: unknown[] = []
  let price = 0
  await page.setViewportSize({ width: 375, height: 812 })
  await mockScopeContextHandshake(page)
  await mockPurchaseBase(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1'), (route) =>
    route.fulfill(
      json(
        draftPurchase('p1', {
          // A car from the old system can lack a VIN.
          vin: null as unknown as string,
          status: 'RECEIVED',
          acquisition_kind: 'OPENING_BALANCE',
          purchase_number: 'VP-0001',
          purchase_price: price,
          tax_basis: 'EU_TAX_FREE',
          vendor_id: null,
          vehicle_id: 'veh-1',
          received_at: '2026-01-02T12:00:00.000Z',
          opening_import: { job_id: 'job-1', file_name: 'bestand.csv', applied_at: '2026-01-03T12:00:00.000Z' },
        }),
      ),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/reversal'), (route) =>
    route.fulfill(json({ purchaseId: 'p1', status: 'RECEIVED', eligible: true, blockedCode: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p1/opening-price'), (route) => {
    sent.push(route.request().postDataJSON())
    price = 20000
    return route.fulfill(json({}, 201))
  })
  await page.goto('/vehicle-stock/purchases/p1')
  return sent
}

async function openDryRun(page: Page) {
  const headers = 'external_id;vehicle_external_id;site_code;inventory_role;tax_basis;received_on;purchase_price'
  const mapping = Object.fromEntries(headers.split(';').map((key) => [key, key]))
  const group = (inventory_role: string, tax_basis: string, count: number, value: string, without_price = 0) => ({
    site_code: 'MAIN',
    inventory_role,
    tax_basis,
    count,
    purchase_price: value,
    net_value: value,
    without_price,
  })
  const job = {
    id: 'job-4384',
    entity_type: 'VEHICLE_STOCK_OPENING',
    source_system: 'legacy-dms',
    file_name: 'bestand.csv',
    file_sha256: 'sha-4384',
    status: 'DRY_RUN_DONE',
    mapping,
    options: {},
    totals: {
      rows: 4,
      create: 4,
      update: 0,
      skip: 0,
      error: 0,
      vehicle_stock: {
        groups: [
          { ...group('DEMO', 'VAT_SHOWN', 1, '24000.00'), net_value: '20000.00' },
          group('USED', 'EU_TAX_FREE', 1, '0.00', 1),
          group('USED', 'PRIVATE_SELLER', 2, '31500.00'),
        ],
        cars_without_price: [{ external_id: 'B-3', vin: 'WVWZZZ1JZXW000003', days_in_stock: 100 }],
      },
    },
    created_by: null,
    created_at: new Date().toISOString(),
    applied_at: null,
  }
  await page.setViewportSize({ width: 375, height: 812 })
  const route = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body)))
  await route('/api/finance/settings', createMockFinanceSettings())
  await route('/api/imports/entity-types', [])
  await route('/api/margin-rules/threshold', { threshold_percent: null })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (r) =>
    r.fulfill(json({ data: [], meta: { page: 1, pageSize: 100, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await mockScopeContextHandshake(page)
  await route('/api/imports/sources', {
    data: [
      {
        id: 'source-1',
        key: 'legacy-dms',
        label: 'legacy-dms',
        is_default: true,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  })
  await route('/api/imports/templates/VEHICLE_STOCK_OPENING', {
    entity_type: 'VEHICLE_STOCK_OPENING',
    fields: [],
    csv: `${headers}\n`,
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/mapping-profiles'), (r) => r.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (r) =>
    r.request().method() === 'POST' ? r.fulfill(json(job, 201)) : r.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/job-4384/rows'), (r) =>
    r.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 200 } })),
  )

  await page.goto('/settings/data-import?entity=VEHICLE_STOCK_OPENING')
  await page.getByRole('button', { name: de.source.continue }).first().click()
  await page.setInputFiles('#import-file', {
    name: 'bestand.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`${headers}\nB-1;V-1;MAIN;USED;PRIVATE_SELLER;2026-01-02;10000\n`, 'utf8'),
  })
  await page.getByRole('button', { name: de.upload.continue }).click()
  await page.getByRole('button', { name: de.mapping.runDryRun }).click()
}

test.describe('Vehicle stock opening (AUT-4384)', () => {
  test('WHEN an imported car has no price THEN the purchase page takes it in a dialog', async ({ page }) => {
    const problems = watchForErrors(page)
    const sent = await openPurchase(page)
    const section = page.getByTestId('purchase-opening')
    await expect(section.getByText(texts.priceMissing)).toBeVisible()
    await section.scrollIntoViewIfNeeded()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, 'aut4384-opening-purchase-de-375')

    const add = section.getByRole('button', { name: texts.addPrice })
    await expect.poll(async () => Math.round((await add.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await add.click()
    const dialog = page.getByRole('dialog')
    const save = dialog.getByRole('button', { name: texts.save })
    await expect(save).toHaveAccessibleDescription(texts.priceMissingReason)
    await attach(page, 'aut4384-add-price-dialog-de-375')
    await dialog.getByRole('textbox').fill('20000')
    await save.click()

    await expect(page.locator('[data-sonner-toast]').filter({ hasText: texts.priceSaved })).toBeVisible()
    await expect(section.getByText(texts.priceMissing)).toHaveCount(0)
    expect(sent).toEqual([{ purchase_price: 20000 }])
    await attach(page, 'aut4384-price-saved-de-375')
    expect(problems).toEqual([])
  })

  test('WHEN the stock file is checked THEN the dry run shows number and value by kind and tax scheme', async ({ page }) => {
    await openDryRun(page)

    const totals = page.getByTestId('vehicle-stock-totals')
    await expect(totals).toContainText(de.dryRun.vehicleStock.bases.PRIVATE_SELLER)
    await expect(totals).toContainText('WVWZZZ1JZXW000003')
    await totals.scrollIntoViewIfNeeded()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, 'aut4384-dry-run-totals-de-375')
  })
})
