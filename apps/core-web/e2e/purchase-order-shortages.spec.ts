import { expect, test, type Page } from './fixtures/test'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockDeliveryTargets } from './utils/mock-delivery-targets'
import { createMockListResponse, createMockPurchaseOrder, createMockStockTransfer, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { RecordPagePOM } from './pom/RecordPagePOM'

/** AUT-1575: parts staff orders open parts requests of workshop orders; lines show the job, goods receipt shows the target. */
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 375, height: 812 }
const text = DE_FINANCE.shortages
const PALETTE_PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
/** One card per vehicle make; the default view bundles by vendor (AUT-2781). */
const MAKE_VIEW = '/purchase-orders/shortages?view=make'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const vendor = createMockVendor({ id: 'vendor-vw', name: 'Teile Nord', supportedBrands: [{ id: 7, name: 'VW' }] as never })
const shortage = {
  workshopOrderId: 'wo-3',
  workshopOrderNumber: 'WO-2026-0003',
  workshopTaskId: 'task-1',
  workshopTaskLineItemId: 'line-1',
  itemNo: 'BP-1',
  description: 'Bremsbeläge vorne',
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'site-1',
  vehicleMake: 'VW',
  vehicleMakeBrandId: 7,
  plate: 'W-7741UA',
  customerName: 'Erika Musterfrau',
  scheduledStartAt: '2026-12-09T08:00:00.000Z',
  catalogItemId: 'cat-1',
  suggestedUnitCost: '42.50',
  freeQuantity: '0',
  reserveLocationId: null,
  openOrderQuantity: '0',
  openOrders: [],
  catalogItemBrandId: 7,
  catalogItemBrandName: 'VW',
  catalogItemUnit: 'pcs',
  otherSiteStock: [],
  openTransfers: [],
  vendorCosts: [] as { vendorId: string; unitCost: string }[],
  vendorHistory: [] as { vendorId: string; vendorName: string; brandIds: number[]; lastOrderedAt: string }[],
  brandHasVendor: true,
  suggestedVendorIds: [] as string[],
}
/** A second VW vendor: with two fitting and no history, the user has to choose. */
const secondVendor = createMockVendor({ id: 'vendor-sued', name: 'Teile Süd', supportedBrands: [{ id: 7, name: 'VW' }] as never })
const jobReservation = {
  status: 'ORDERED',
  outstandingQuantity: 1,
  workshopOrderId: 'wo-3',
  workshopOrderNumber: 'WO-2026-0003',
  plate: 'W-7741UA',
  scheduledStartAt: '2026-12-09T08:00:00.000Z',
  toteId: 'tote-3',
  toteCode: 'TOTE-003',
}
const orderedPo = createMockPurchaseOrder({
  id: 'po-shortage',
  order_number: 'PO-2026-0042',
  status: 'DRAFT',
  vendor_id: vendor.id,
  vendor,
  items: [
    {
      id: 'item-1',
      catalog_item_id: 'cat-1',
      quantity: 1,
      quantity_received: 0,
      unit_cost: '42.50',
      catalog_item: { sku: 'BP-1', name: 'Bremsbeläge vorne' },
      job_reservation: jobReservation,
    },
  ] as never,
})

test.beforeEach(async ({ page }) => mockDeliveryTargets(page))

/** Shell calls the flow does not care about, answered empty so no unmocked request reaches the dev proxy. */
async function mockShell(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  // The queue asks for open drafts to offer them; tests with drafts or an order list override this.
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/inventory/locations', '/api/workshop/resources']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill(json(createMockListResponse([]))))
  // Cmd+K also asks the server, a moment after the last key; no hits.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
}

/** `GET /api/vendors` as the server answers it: `requiredBrandIds` (all of them), name search and one page (AUT-2782). */
async function mockVendors(page: Page, vendors: ReturnType<typeof createMockVendor>[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => {
    const params = new URL(route.request().url()).searchParams
    const required = params.get('requiredBrandIds')?.split(',').map(Number) ?? []
    const rows = vendors
      .filter((entry) => !entry.supportedBrands?.length || required.every((id) => entry.supportedBrands!.some((brand) => brand.id === id)))
      .filter((entry) => entry.name.toLowerCase().includes((params.get('search') ?? '').toLowerCase()))
    const pageSize = Number(params.get('pageSize') ?? rows.length)
    return route.fulfill(json({ data: rows.slice(0, pageSize), meta: { total: rows.length, page: 1, pageSize, pageCount: 1 } }))
  })
}

async function mockQueue(page: Page, shortages: unknown[], vendors = [vendor, secondVendor]) {
  await mockShell(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
    route.fulfill(json({ data: shortages, meta: { total: shortages.length, page: 1, pageSize: 1, pageCount: 1 } })),
  )
  await mockVendors(page, vendors)
}

async function pickVendor(page: Page) {
  await page.getByRole('combobox', { name: DE_FINANCE.columns.vendor }).click()
  await page.getByRole('option', { name: 'Teile Nord' }).click()
}

const lineBox = (page: Page) => page.getByTestId('shortage-row').getByRole('checkbox')
/** The checkbox in the header of the only card. */
const groupBox = (page: Page) => page.getByRole('checkbox', { name: /^Alle Positionen von / })

/** Opened from the menu nothing is ticked (AUT-4406): one click ticks every line of the only card. */
async function tickAll(page: Page) {
  await expect(groupBox(page)).not.toBeChecked()
  await groupBox(page).click()
  await expect(groupBox(page)).toBeChecked()
}

test.describe('AUT-1575: order missing parts of workshop orders', () => {
  test('orders a shortage in few clicks, the line shows the job and the receipt names the tote', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: { url: string; body: unknown }[] = []
    await mockQueue(page, [shortage])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
      posts.push({ url: route.request().url(), body: route.request().postDataJSON() })
      await route.fulfill(json(orderedPo, 201))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.setViewportSize(DESKTOP)

    await page.goto('/purchase-orders')
    await page.getByRole('main').getByRole('link', { name: DE_FINANCE.purchaseOrders.list.shortages }).click()
    await expect(page.getByRole('heading', { level: 1, name: text.title })).toBeVisible()
    const row = page.getByTestId('shortage-row')
    await expect(row).toContainText('WO-2026-0003')
    await expect(row).toContainText('W-7741UA')
    await expect(row).toContainText('Termin 09.12.')
    await testInfo.attach('shortages-list-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    // The list opens by vendor: the only fitting vendor is already proposed.
    await expect(page.getByRole('heading', { name: 'Teile Nord' })).toBeVisible()
    await tickAll(page)
    await page.getByRole('button', { name: text.order }).click()

    await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
    const job = page.getByTestId('job-reservation')
    await expect(job).toContainText('für WO-2026-0003 · W-7741UA · Termin 09.12.')
    await expect(job.getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-3')
    await testInfo.attach('purchase-order-job-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await new RecordPagePOM(page).run('purchaseOrder.receive')
    await expect(page.getByTestId('receive-target')).toHaveText('→ Auftragskiste TOTE-003')
    await testInfo.attach('receive-target-tote-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    expect(posts.map((post) => post.body)).toEqual([
      { vendorId: 'vendor-vw', items: [{ workshopTaskLineItemId: 'line-1', quantity: 1, unitCost: 42.5 }] },
    ])
    expect(errors).toEqual([])
  })

  async function openReceiveDialog(
    page: Page,
    job: typeof jobReservation | null,
    onReceive?: (body: unknown) => void,
    order?: typeof orderedPo,
    viewport = DESKTOP,
    /** What the order reads as once the receipt is posted; without it the order stays unreceived. */
    received?: typeof orderedPo,
  ) {
    await mockShell(page)
    const po = order ?? { ...orderedPo, items: [{ ...orderedPo.items[0], job_reservation: job }] }
    let current = po
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(current)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receive'), (route) => {
      onReceive?.(route.request().postDataJSON())
      current = received ?? po
      return route.fulfill(json({ ...current, status: 'COMPLETED' }))
    })
    await page.setViewportSize(viewport)
    await page.goto('/purchase-orders/po-shortage')
    await new RecordPagePOM(page).run('purchaseOrder.receive')
  }

  test('goods receipt names the target for stock', async ({ page }, testInfo) => {
    await openReceiveDialog(page, null)
    await expect(page.getByTestId('receive-target')).toHaveCount(0)
    await testInfo.attach('receive-target-stock-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2759: goods receipt for an order without tote books without error', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const bodies: unknown[] = []
    await openReceiveDialog(page, { ...jobReservation, toteId: null, toteCode: null }, (body) => bodies.push(body))
    await expect(page.getByTestId('receive-target')).toHaveText('→ Freie Auftragskiste, sonst Lager')
    await testInfo.attach('receive-target-no-tote-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: DE_FINANCE.purchaseOrders.detail.receiveDialog.receiveAll }).click()
    await page.getByRole('button', { name: DE_FINANCE.actions.confirmReceipt }).click()
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible()
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.receiveFailed)).toHaveCount(0)
    expect(bodies).toHaveLength(1)
    await testInfo.attach('receive-no-tote-booked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  for (const [label, viewport] of [['1280', DESKTOP], ['375', PHONE]] as const) {
    test(`AUT-3284: a released and a reserved line are received in one step (${label})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const bodies: unknown[] = []
      const released = {
        ...orderedPo.items[0],
        id: 'item-2',
        catalog_item_id: 'cat-2',
        catalog_item: { sku: 'OF-1', name: 'Ölfilter' },
        job_reservation: { ...jobReservation, status: 'CANCELLED' },
      }
      const po = { ...orderedPo, items: [orderedPo.items[0], released] }
      const received = {
        ...po,
        status: 'COMPLETED',
        items: po.items.map((item) => ({ ...item, quantity_received: 1 })),
      } as typeof orderedPo
      await openReceiveDialog(page, jobReservation, (body) => bodies.push(body), po, viewport, received)

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('job-released')).toHaveText(DE_FINANCE.purchaseOrders.detail.releasedFromOrder)
      await expect(dialog.getByTestId('job-reservation')).toHaveCount(1)
      await testInfo.attach(`receive-released-line-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: DE_FINANCE.purchaseOrders.detail.receiveDialog.receiveAll }).click()
      await page.getByRole('button', { name: DE_FINANCE.actions.confirmReceipt }).click()
      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible()
      expect(bodies).toEqual([
        expect.objectContaining({ items: [{ itemId: 'item-1', quantity: 1 }, { itemId: 'item-2', quantity: 1 }] }),
      ])

      // The order page now shows the received order: completed, both lines received, nothing open.
      await expect(dialog).toBeHidden()
      await expect(page.getByText('Abgeschlossen', { exact: true }).first()).toBeVisible()
      // Ordered, received, remaining of each line (phone cards, desktop table columns).
      for (const sku of ['BP-1', 'OF-1']) {
        if (label === '375') {
          const card = page.getByTestId('po-line-card').filter({ hasText: sku })
          await expect(card.locator('dl').first().locator('dd')).toHaveText(['1', '1', '0'])
        } else {
          const cells = page.getByRole('row').filter({ hasText: sku }).getByRole('cell')
          await expect(cells.nth(2)).toHaveText('1')
          await expect(cells.nth(3)).toHaveText('1')
          await expect(cells.nth(4)).toHaveText('0')
        }
      }
      const lines = label === '375' ? page.getByTestId('po-line-cards') : page.getByRole('table').filter({ hasText: 'OF-1' })
      await lines.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toBeVisible()
      // Finishes the toast and dialog transitions, so neither is caught mid-fade.
      await testInfo.attach(`receive-released-booked-de-${label}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('AUT-2780: a make without a linked brand is orderable', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: unknown[] = []
    await mockQueue(page, [{ ...shortage, vehicleMake: 'Renault', vehicleMakeBrandId: null }])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
      posts.push(route.request().postDataJSON())
      await route.fulfill(json(orderedPo, 201))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await page.setViewportSize(DESKTOP)

    await page.goto(MAKE_VIEW)
    const group = page.getByTestId('shortage-group')
    await expect(group).toContainText('Renault')
    await expect(group).not.toContainText('unbekannt')
    await expect(lineBox(page)).toBeEnabled()
    await pickVendor(page)
    await tickAll(page)
    await expect(page.getByRole('button', { name: text.order })).toBeEnabled()
    await testInfo.attach('shortages-no-brand-orderable-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: text.order }).click()
    await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
    expect(posts).toEqual([
      { vendorId: 'vendor-vw', items: [{ workshopTaskLineItemId: 'line-1', quantity: 1, unitCost: 42.5 }] },
    ])
    expect(errors).toEqual([])
  })

  test('a line without a catalog article offers "Artikel zuordnen"; after assigning it is orderable (AUT-2309)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    let assigned = false
    const freeTextLine = { ...shortage, catalogItemId: null, suggestedUnitCost: null, itemNo: '', description: 'Kennzeichenhalter vorne' }
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) => {
      const rows = [assigned ? { ...shortage, itemNo: 'BP-1', catalogItemId: 'cat-1' } : freeTextLine]
      return route.fulfill(json({ data: rows, meta: { total: 1, page: 1, pageSize: 1, pageCount: 1 } }))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill(json(createMockListResponse([{ id: 'cat-1', sku: 'BP-1', name: 'Bremsbeläge vorne', price: 42.5, quantity_available: 5, default_location: 'A-01-02' }]))),
    )
    await page.route(/\/api\/workshop\/part-requests\/line-1\/assign/, (route) => {
      assigned = true
      return route.fulfill(json({ id: 'line-1', partExecutionStatus: 'PENDING_PICK' }))
    })
    await page.setViewportSize(DESKTOP)

    await page.goto(MAKE_VIEW)
    const row = page.getByTestId('shortage-row')
    await expect(row.getByRole('button', { name: text.assign })).toBeVisible()
    await expect(row.getByText('Kein Katalogartikel')).toHaveCount(0)
    await expect(row.getByRole('checkbox')).toBeDisabled()
    await testInfo.attach('shortages-assign-offer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await row.getByRole('button', { name: text.assign }).click()
    await page.getByText('BP-1', { exact: true }).click()
    await expect(row.getByRole('checkbox')).toBeEnabled()
    await expect(row.getByRole('button', { name: text.assign })).toHaveCount(0)
    await testInfo.attach('shortages-assigned-checkbox-enabled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('a disabled "Bestellen" button names the reason directly below it (AUT-2309)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockQueue(page, [shortage])
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByRole('button', { name: text.order })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(text.reason.vendor)
    await testInfo.attach('shortages-disabled-reason-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await pickVendor(page)
    await tickAll(page)
    await expect(page.getByRole('button', { name: text.order })).toBeEnabled()
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  for (const { width, size } of [{ width: 1280, size: DESKTOP }, { width: 375, size: PHONE }]) {
    test(`AUT-2785: a unit cost outside the limits marks its field and sends nothing; 0 stays allowed (de-${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts: unknown[] = []
      await mockQueue(page, [shortage, { ...shortage, workshopTaskLineItemId: 'line-7', itemNo: 'AF-1030-AUD', description: 'Luftfilter' }])
      await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), (route) => {
        posts.push(route.request().postDataJSON())
        return route.fulfill(json(orderedPo, 201))
      })
      await page.setViewportSize(size)
      await page.goto('/purchase-orders/shortages')
      await pickVendor(page)
      await tickAll(page)
      const field = page.getByRole('textbox', { name: 'Stückkosten AF-1030-AUD' })
      const other = page.getByRole('textbox', { name: 'Stückkosten BP-1' })
      const order = page.getByRole('button', { name: text.order })

      for (const value of ['', 'abc', '-3', '99999999999']) {
        await field.fill(value)
        await expect(field).toHaveAttribute('aria-invalid', 'true')
        await expect(field).toHaveAccessibleDescription(text.unitCostError)
        await expect(other).not.toHaveAttribute('aria-invalid')
        await expect(order).toBeDisabled()
      }
      expect(posts).toEqual([])
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-unit-cost-out-of-range-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await field.fill('0')
      await expect(field).not.toHaveAttribute('aria-invalid')
      await expect(page.getByTestId('field-error')).toHaveCount(0)
      await expect(order).toBeEnabled()
      await testInfo.attach(`shortages-unit-cost-zero-allowed-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN a customer line is short THEN its supplier order is created from it in a dialog (de-375, AUT-4512)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: unknown[] = []
    await mockQueue(page, [], [vendor])
    const counterLine = {
      salesOrderItemId: 'so-line-1',
      salesOrderId: 'so-1',
      orderNumber: 'SO-2026-0007',
      customerName: 'Erika Musterfrau',
      catalogItemId: 'cat-1',
      sku: 'WB-1',
      name: 'Wischerblatt',
      unit: 'pcs',
      brandId: null,
      shortageQuantity: '2',
      suggestedUnitCost: '8.50',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/counter-parts/demand'), (route) => route.fulfill(json([counterLine])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/counter-parts/supplier-orders'), (route) => {
      posts.push(route.request().postDataJSON())
      return route.fulfill(json({ purchaseOrderId: 'po-counter', orderNumber: 'PO-2026-0050' }, 201))
    })
    await page.setViewportSize(PHONE)
    await page.goto('/purchase-orders/shortages')

    await page.getByRole('checkbox', { name: 'Wischerblatt auswählen' }).check()
    await page.getByRole('button', { name: 'Auswahl bestellen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Lieferantenbestellung' })
    // Only one vendor carries the part, so it is preselected.
    await expect(dialog.getByRole('combobox', { name: 'Lieferant' })).toContainText('Teile Nord')
    await expect(dialog.getByText('2 Stk.')).toBeVisible()
    // The customer sees the screen: purchase prices show only on request (AUT-4741).
    const unitCost = dialog.getByRole('textbox', { name: 'EK netto je Einheit: Wischerblatt' })
    await expect(unitCost).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Einkaufspreise anzeigen' }).click()
    await expect(unitCost).toHaveValue('8,50')
    await expectNoPageScroll(page)
    await testInfo.attach('counter-order-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Bestellung anlegen' }).click()
    await expect(page.getByText('Bestellung PO-2026-0050 angelegt')).toBeVisible()
    expect(posts).toEqual([{ vendorId: 'vendor-vw', lines: [{ salesOrderItemId: 'so-line-1', unitCost: 8.5 }] }])
    expect(errors).toEqual([])
  })

  test('is usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await page.setViewportSize(PHONE)
    await page.goto(MAKE_VIEW)
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await expectNoPageScroll(page)
    for (const target of [groupBox(page), lineBox(page), page.getByRole('button', { name: text.order }), page.getByRole('combobox', { name: DE_FINANCE.columns.vendor })]) {
      await expect.poll(heightOf(target)).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('shortages-list-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  for (const { width, size } of [{ width: 375, size: PHONE }, { width: 1280, size: DESKTOP }]) {
    test(`WHEN no vendor is chosen THEN Bestellen is disabled and "Lieferant wählen" stands under it (de-${width})`, async ({ page }, testInfo) => {
      await mockQueue(page, [shortage])
      await page.setViewportSize(size)
      await page.goto(MAKE_VIEW)
      const order = page.getByRole('button', { name: text.order })
      await expect(order).toBeDisabled()
      await expect(order).not.toHaveAttribute('title')
      const reason = page.getByTestId('disabled-reason')
      await expect(reason).toHaveText(text.reason.vendor)
      const boxes = await settledBoxes(page, { order, reason })
      expect(boxes.reason.y).toBeGreaterThanOrEqual(boxes.order.y + boxes.order.height - 1)
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-order-no-vendor-reason-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await pickVendor(page)
      await tickAll(page)
      await expect(order).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`shortages-order-vendor-chosen-no-reason-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('no disabled Bestellen button is ever without a visible reason line', async ({ page }) => {
    await mockQueue(page, [shortage])
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByRole('button', { name: text.order })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toBeVisible()
    await pickVendor(page)
    await tickAll(page)
    await page.getByLabel(DE_FINANCE.columns.unitCost).fill('abc')
    await expect(page.getByRole('button', { name: text.order })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(text.reason.cost)
  })

  test('WHEN Stückpreis „1.234,50“ THEN Bestellen aktiv, kein Grund (AUT-2764)', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await pickVendor(page)
    await tickAll(page)
    await page.getByLabel(DE_FINANCE.columns.unitCost).fill('1.234,50')
    await expect(page.getByRole('button', { name: text.order })).toBeEnabled()
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('shortages-unit-cost-thousand-dot-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  /** AUT-2763: the line shows free stock and open orders; covered lines are not preselected and are reserved instead. */
  const stockedLine = { ...shortage, workshopTaskLineItemId: 'line-s', itemNo: 'SP-1029-VOL', description: 'Zündkerze', shortageQuantity: '4', freeQuantity: '20', reserveLocationId: 'bin-1' }
  const onOrderLine = {
    ...shortage,
    workshopTaskLineItemId: 'line-o',
    itemNo: 'AF-1030-AUD',
    description: 'Luftfilter',
    shortageQuantity: '2',
    openOrderQuantity: '10',
    openOrders: [{ purchaseOrderId: 'po-6', orderNumber: 'PO-2026-0006', quantity: '10' }],
  }

  for (const { width, size } of [{ width: 1280, size: DESKTOP }, { width: 375, size: PHONE }]) {
    test(`WHEN free stock covers a line THEN it shows Frei, is not preselected and is reserved; an open order shows with its link (de-${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const reservations: unknown[] = []
      let rows: unknown[] = [stockedLine, onOrderLine]
      await mockShell(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
        route.fulfill(json({ data: rows, meta: { total: rows.length, page: 1, pageSize: 1, pageCount: 1 } })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
      await page.route(AutoCorePage.apiRouteMatcher('/api/parts-reservations'), async (route) => {
        reservations.push(route.request().postDataJSON())
        rows = [onOrderLine]
        await route.fulfill(json({ id: 'res-1' }, 201))
      })
      await page.setViewportSize(size)
      // Opened from the order, its lines are preselected (AUT-4406), except the covered one.
      await page.goto(`${MAKE_VIEW}&order=wo-3`)

      const stocked = page.getByTestId('shortage-row').filter({ hasText: 'SP-1029-VOL' })
      const ordered = page.getByTestId('shortage-row').filter({ hasText: 'AF-1030-AUD' })
      await expect(stocked.getByTestId('shortage-stock')).toContainText('Frei 20')
      await expect(ordered.getByTestId('shortage-stock')).toContainText('Bestellt 10 (PO-2026-0006)')
      await expect(ordered.getByRole('link', { name: 'PO-2026-0006' })).toHaveAttribute('href', '/purchase-orders/po-6')
      await expect(stocked.getByRole('checkbox')).not.toBeChecked()
      await expect(ordered.getByRole('checkbox')).toBeChecked()
      await expectNoPageScroll(page)
      const reserve = stocked.getByRole('button', { name: text.reserve })
      await expect.poll(heightOf(reserve)).toBeGreaterThanOrEqual(size === PHONE ? 44 : 32)
      await testInfo.attach(`shortages-free-stock-open-order-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await reserve.click()
      await expect(page.getByTestId('shortage-row')).toHaveCount(1)
      await expect(page.getByTestId('shortage-row')).toContainText('AF-1030-AUD')
      expect(reservations).toEqual([{ workshopTaskLineItemId: 'line-s', quantity: 4, locationId: 'bin-1' }])
      await testInfo.attach(`shortages-reserved-line-gone-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('a failed reservation keeps the line and shows a message (AUT-2763)', async ({ page }, testInfo) => {
    await mockQueue(page, [stockedLine])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-reservations'), (route) =>
      route.fulfill(json({ statusCode: 422, message: 'No stock' }, 422)),
    )
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await page.getByRole('button', { name: text.reserve }).click()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toBeVisible()
    await expect(page.getByTestId('shortage-row')).toHaveCount(1)
    await testInfo.attach('shortages-reserve-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Cmd+K offers Reservieren for a covered line (AUT-2763)', async ({ page }, testInfo) => {
    await mockQueue(page, [stockedLine])
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    // The action shows before the palette asks the server; wait for both, so that every run covers the finished search.
    const searched = page.waitForResponse('**/api/search/stream')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('reservieren')
    await searched
    await expect(page.getByRole('option', { name: /Reservieren/ }).first()).toBeVisible()
    await testInfo.attach('shortages-cmdk-reserve-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  /** AUT-2757: the vendor choice follows the brand of the article, not of the vehicle. */
  const skodaVendor = createMockVendor({ id: 'vendor-skoda', name: 'Skoda Parts Direct', supportedBrands: [{ id: 11, name: 'Skoda' }] as never })
  const boschVendor = createMockVendor({ id: 'vendor-bosch', name: 'Bosch Dienst', supportedBrands: [{ id: 5, name: 'Bosch' }] as never })
  const skodaBosch = { ...shortage, workshopTaskLineItemId: 'line-bosch', itemNo: 'BP-1020-BOS', vehicleMake: 'Skoda', vehicleMakeBrandId: 11, catalogItemBrandId: 5, catalogItemBrandName: 'Bosch' }
  const skodaVw = { ...skodaBosch, workshopTaskLineItemId: 'line-vw', itemNo: 'SP-1029-VOL', catalogItemBrandId: 7, catalogItemBrandName: 'Volkswagen' }

  async function mockSkoda(page: Page, rows: unknown[]) {
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
      route.fulfill(json({ data: rows, meta: { total: rows.length, page: 1, pageSize: 1, pageCount: 1 } })),
    )
    await mockVendors(page, [skodaVendor, boschVendor])
  }

  test('WHEN a Bosch part is short on a Skoda THEN the Bosch vendor is offered and the order is created (AUT-2757)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posts: unknown[] = []
    await mockSkoda(page, [skodaBosch])
    const po = {
      ...orderedPo,
      vendor_id: boschVendor.id,
      vendor: boschVendor,
      items: [{ ...orderedPo.items[0], catalog_item: { sku: 'BP-1020-BOS', name: 'Bremsbeläge vorne' } }],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
      posts.push(route.request().postDataJSON())
      await route.fulfill(json(po, 201))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(po)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-bosch/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)

    await page.getByRole('combobox', { name: DE_FINANCE.columns.vendor }).click()
    await expect(page.getByRole('group', { name: text.otherBrandVendors }).getByRole('option', { name: 'Skoda Parts Direct' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Bosch Dienst' })).toBeVisible()
    await testInfo.attach('shortages-skoda-bosch-vendor-offered-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('option', { name: 'Bosch Dienst' }).click()
    await tickAll(page)
    await page.getByRole('button', { name: text.order }).click()
    await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
    await expect(page.getByText('Bosch Dienst').first()).toBeVisible()
    await expect(page.getByText('BP-1020-BOS').first()).toBeVisible()
    await testInfo.attach('shortages-skoda-bosch-order-created-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(posts).toEqual([
      { vendorId: 'vendor-bosch', items: [{ workshopTaskLineItemId: 'line-bosch', quantity: 1, unitCost: 42.5 }] },
    ])
    expect(errors).toEqual([])
  })

  test('WHEN the chosen vendor lacks the brand THEN a warning is confirmed before ordering (de-375, AUT-4351)', async ({ page }, testInfo) => {
    const posts: unknown[] = []
    await mockSkoda(page, [skodaBosch])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
      const body = route.request().postDataJSON() as { confirmOtherBrands?: boolean }
      posts.push(body)
      await route.fulfill(
        body.confirmOtherBrands
          ? json(orderedPo, 201)
          : json({ statusCode: 400, code: 'VENDOR_BRAND_NOT_SUPPORTED', message: 'x', vendorName: 'Skoda Parts Direct', brandName: 'Bosch', itemNo: 'BP-1020-BOS' }, 400),
      )
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await page.setViewportSize(PHONE)
    await page.goto(MAKE_VIEW)
    await page.getByRole('combobox', { name: DE_FINANCE.columns.vendor }).click()
    await page.getByRole('option', { name: 'Skoda Parts Direct' }).click()
    await tickAll(page)
    await page.getByRole('button', { name: text.order }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Skoda Parts Direct')
    await expect(dialog).toContainText('BP-1020-BOS')
    await expectNoPageScroll(page)
    await testInfo.attach('purchase-other-brand-warning-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: DE_FINANCE.otherBrand.confirm }).click()
    await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
    expect(posts.at(-1)).toMatchObject({ vendorId: 'vendor-skoda', confirmOtherBrands: true })
  })

  for (const { width, size } of [{ width: 375, size: PHONE }, { width: 1280, size: DESKTOP }]) {
    test(`WHEN no vendor carries all parts THEN the page names the part and splitting the selection offers a vendor (de-${width}, AUT-2757)`, async ({ page }, testInfo) => {
      await mockSkoda(page, [skodaBosch, { ...skodaVw, brandHasVendor: false }])
      await page.setViewportSize(size)
      await page.goto(MAKE_VIEW)
      const hint = page.getByTestId('no-vendor-hint')
      await tickAll(page)
      await expect(hint).toContainText('SP-1029-VOL (Volkswagen)')
      await expect(hint).not.toContainText('BP-1020-BOS')
      await expect(page.getByTestId('disabled-reason')).toHaveText(text.reason.vendor)
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-no-vendor-for-parts-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('checkbox', { name: /SP-1029-VOL/ }).click()
      await expect(hint).toHaveCount(0)
      await expect(page.getByRole('combobox', { name: DE_FINANCE.columns.vendor })).toBeVisible()
      await testInfo.attach(`shortages-selection-split-vendor-offered-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('shows the empty state', async ({ page }, testInfo) => {
    await mockQueue(page, [])
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByText(text.empty)).toBeVisible()
    await testInfo.attach('shortages-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('shows a load error', async ({ page }, testInfo) => {
    await mockShell(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
      route.fulfill(json({ statusCode: 500, message: 'Internal Server Error' }, 500)),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByText(text.loadFailed)).toBeVisible()
    await testInfo.attach('shortages-load-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('keeps the page and shows a message when the order fails', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), (route) =>
      route.fulfill(json({ statusCode: 422, message: 'nope' }, 422)),
    )
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await pickVendor(page)
    await tickAll(page)
    await page.getByRole('button', { name: text.order }).click()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toBeVisible()
    await expect(page).toHaveURL(/\/purchase-orders\/shortages\?view=make$/)
    await testInfo.attach('shortages-order-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2758: a rejected order keeps the line, vendor and price, a new session still lists it, and a corrected price orders it', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const bodies: { vendorId: string; items: { unitCost: number }[] }[] = []
    await mockQueue(page, [shortage])
    let attempt = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
      bodies.push(route.request().postDataJSON())
      attempt += 1
      await route.fulfill(attempt === 1 ? json({ statusCode: 422, message: 'price too large' }, 422) : json(orderedPo, 201))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await pickVendor(page)
    await tickAll(page)
    await page.getByLabel(DE_FINANCE.columns.unitCost).fill('99999')
    await page.getByRole('button', { name: text.order }).click()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toBeVisible()

    // The row stays with its vendor and price, so both can be changed right here.
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await expect(page.getByLabel(DE_FINANCE.columns.unitCost)).toHaveValue('99999')
    await testInfo.attach('shortages-order-rejected-row-kept-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    // Another session: nothing was kept on the server, nothing in the browser storage either.
    await page.evaluate(() => window.sessionStorage.clear())
    await page.reload()
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await expect(page.getByTestId('shortage-row')).toContainText('WO-2026-0003')
    await testInfo.attach('shortages-new-session-row-listed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await pickVendor(page)
    await tickAll(page)
    await page.getByLabel(DE_FINANCE.columns.unitCost).fill('45')
    await page.getByRole('button', { name: text.order }).click()
    await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
    expect(bodies.map((body) => body.items[0]?.unitCost)).toEqual([99999, 45])
    expect(errors.filter((error) => !/422/.test(error))).toEqual([])
  })

  for (const { width, size } of [{ width: 375, size: PHONE }, { width: 1280, size: DESKTOP }]) {
    test(`WHEN one vendor fits THEN it is preselected and the ticked line is ordered (de-${width}, AUT-2782)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts: unknown[] = []
      await mockQueue(page, [shortage], [vendor])
      await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
        posts.push(route.request().postDataJSON())
        await route.fulfill(json(orderedPo, 201))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
      await page.setViewportSize(size)
      await page.goto('/purchase-orders/shortages')

      await expect(page.getByRole('combobox', { name: DE_FINANCE.columns.vendor })).toHaveText('Teile Nord')
      await tickAll(page)
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-single-vendor-preselected-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      await page.getByRole('button', { name: text.order }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)
      await expect(page.getByTestId('job-reservation')).toBeVisible()
      await testInfo.attach(`shortages-single-vendor-ordered-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(posts).toEqual([
        { vendorId: 'vendor-vw', items: [{ workshopTaskLineItemId: 'line-1', quantity: 1, unitCost: 42.5 }] },
      ])
      expect(errors).toEqual([])
    })

    test(`WHEN several vendors fit THEN the last used one is preselected with its last price (de-${width}, AUT-2782)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const known = {
        ...shortage,
        vendorCosts: [{ vendorId: 'vendor-sued', unitCost: '37.5' }],
        vendorHistory: [{ vendorId: 'vendor-sued', vendorName: 'Teile Süd', brandIds: [7], lastOrderedAt: '2026-11-02T00:00:00.000Z' }],
      }
      await mockQueue(page, [known])
      await page.setViewportSize(size)
      await page.goto('/purchase-orders/shortages')
      const picker = page.getByRole('combobox', { name: DE_FINANCE.columns.vendor })
      const price = page.getByLabel(DE_FINANCE.columns.unitCost)

      await expect(picker).toHaveText('Teile Süd')
      await expect(price).toHaveValue('37.5')
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-last-used-vendor-last-price-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await picker.click()
      await page.getByRole('option', { name: 'Teile Nord' }).click()
      await expect(price).toHaveValue('42.50')
      await testInfo.attach(`shortages-price-article-fallback-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await price.fill('41')
      await picker.click()
      await page.getByRole('option', { name: 'Teile Süd' }).click()
      await expect(price).toHaveValue('41')
      await testInfo.attach(`shortages-typed-price-kept-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN there are 101 vendors THEN the 101st is found by searching (de-${width}, AUT-2782)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const many = Array.from({ length: 101 }, (_, index) =>
        createMockVendor({ id: `vendor-${index}`, name: `Lieferant ${String(index + 1).padStart(3, '0')}`, supportedBrands: [{ id: 7, name: 'VW' }] as never }),
      )
      await mockQueue(page, [shortage], many)
      await page.setViewportSize(size)
      await page.goto('/purchase-orders/shortages')
      const picker = page.getByRole('combobox', { name: DE_FINANCE.columns.vendor })
      await picker.click()
      await expect(page.getByRole('option', { name: 'Lieferant 101' })).toHaveCount(0)
      await page.getByPlaceholder(text.vendorSearch).fill('Lieferant 101')
      await expect(page.getByRole('option')).toHaveText(['Lieferant 101'])
      await expect.poll(async () => Math.round((await page.getByRole('option').boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`shortages-vendor-101-found-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('option', { name: 'Lieferant 101' }).click()
      await expect(picker).toHaveText('Lieferant 101')
      await tickAll(page)
      await expect(page.getByRole('button', { name: text.order })).toBeEnabled()
      expect(errors).toEqual([])
    })
  }

  test('says so when the vendors cannot be loaded (AUT-2782)', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
      route.fulfill(json({ statusCode: 500, message: 'Internal Server Error' }, 500)),
    )
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders/shortages')
    await expect(page.getByText(text.vendorLoadFailed)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: text.order })).toBeDisabled()
    await testInfo.attach('shortages-vendors-load-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('says so when there is no vendor at all (AUT-2782)', async ({ page }, testInfo) => {
    await mockQueue(page, [{ ...shortage, catalogItemBrandId: null }], [])
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders/shortages')
    await expect(page.getByTestId('no-vendor-hint')).toHaveText(text.noVendors)
    await testInfo.attach('shortages-no-vendors-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('closes to no access without the ordering permission and hides the entry', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
    await page.setViewportSize(DESKTOP)
    await page.goto(MAKE_VIEW)
    await expect(page.getByText('Kein Zugriff')).toBeVisible()
    await expect(page.getByTestId('shortage-row')).toHaveCount(0)
    await testInfo.attach('shortages-no-access-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('hides the entry on the order list for a role that may not order requisitions', async ({ page }) => {
    // DEMO reads purchase orders but holds no `parts.requisition.purchase`.
    await mockShell(page)
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'DEMO'))
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders')
    await expect(page.getByRole('heading', { level: 1, name: DE_FINANCE.purchaseOrders.list.title })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: DE_FINANCE.purchaseOrders.list.shortages })).toHaveCount(0)
  })

  test('is reachable from Cmd+K', async ({ page }, testInfo) => {
    await mockQueue(page, [shortage])
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders')
    await expect(page.getByRole('heading', { level: 1, name: DE_FINANCE.purchaseOrders.list.title })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('Teilebedarf')
    const option = page.getByRole('option', { name: /Teilebedarf bestellen/ })
    await expect(option).toBeVisible()
    await testInfo.attach('shortages-cmdk-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await option.click()
    await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
  })
})

/** AUT-3545: the queue names stock at other sites and open transfers, and requests a transfer in one click. */
const GRAZ = { id: 'site-grz', code: 'GRZ', name: 'Graz', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' }
const WIEN = { id: 'site-vie', code: 'VIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' }

const openTransfer = (status: 'REQUESTED' | 'SHIPPED') => ({
  transferId: 'transfer-31',
  transferNumber: 'TR-2026-0031',
  fromSiteName: 'Wien',
  status,
  quantity: '2',
})

/** Appointment two weeks ahead of the run, so it stays a valid needed-by date. */
function transferShortage(openTransfers: ReturnType<typeof openTransfer>[] = []) {
  const appointment = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
  appointment.setUTCHours(9, 0, 0, 0)
  return {
    ...shortage,
    shortageQuantity: '2',
    scheduledStartAt: appointment.toISOString(),
    otherSiteStock: [{ siteId: WIEN.id, siteName: WIEN.name, freeQuantity: '5' }],
    openTransfers,
  }
}

/** The queue lists the transfer on the line once the request was accepted. */
async function mockTransferQueue(page: Page, options: { open?: ReturnType<typeof openTransfer>[]; createStatus?: number } = {}) {
  const posted: unknown[] = []
  let line = transferShortage(options.open)
  await mockQueue(page, [line])
  await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), GRAZ.id)
  for (const path of ['/api/me/sites', '/api/sites']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([WIEN, GRAZ])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
    route.fulfill(json({ data: [line], meta: { total: 1, page: 1, pageSize: 1, pageCount: 1 } })),
  )
  for (const path of ['/api/bays', '/api/workshop/orders']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json([]))
    posted.push(route.request().postDataJSON())
    if (options.createStatus) {
      return route.fulfill(json({ statusCode: options.createStatus, message: 'Stock transfers cannot cross legal entities.' }, options.createStatus))
    }
    line = transferShortage([openTransfer('REQUESTED')])
    return route.fulfill(json(createMockStockTransfer({ id: 'transfer-31', transferNumber: 'TR-2026-0031' }), 201))
  })
  return { posted, neededBy: line.scheduledStartAt.slice(0, 10) }
}

const transferButton = (page: Page) => page.getByRole('button', { name: /BP-1.*aus Wien umlagern/ })
const submitButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: DE_INVENTORY.actions.submitRequest })

for (const [label, viewport] of [['1280', DESKTOP], ['375', PHONE]] as const) {
  test.describe(`AUT-3545: transfer instead of ordering (${label})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
    })

    test('one click opens the prefilled request, and the line then lists the open transfer', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { posted, neededBy } = await mockTransferQueue(page)
      // Opened from the order: its line starts ticked and is unticked once the transfer covers it.
      await page.goto(`${MAKE_VIEW}&order=wo-3`)
      await expect(page.getByRole('checkbox', { name: /BP-1/ })).toBeChecked()

      await expect(page.getByTestId('shortage-other-site')).toContainText('Wien: 5 frei')
      if (label === '375') {
        await expect.poll(heightOf(transferButton(page))).toBeGreaterThanOrEqual(44)
        await expectNoPageScroll(page)
      }
      await testInfo.attach(`shortage-other-site-stock-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await transferButton(page).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('#transfer-from-site')).toContainText('Wien')
      await expect(dialog.locator('#transfer-to-site')).toContainText('Graz')
      await expect(dialog).toContainText('Bremsbeläge vorne')
      await expect(dialog.locator('input[inputmode="decimal"], input[inputmode="numeric"]').first()).toHaveValue('2')
      await expect(dialog.locator('#transfer-workshop-order')).toContainText('WO-2026-0003')
      await expect(dialog.locator('#transfer-needed-by')).toHaveValue(neededBy.split('-').reverse().join('.'))
      await expect(dialog.getByTestId('transfer-already-open')).toHaveCount(0)
      await testInfo.attach(`shortage-transfer-prefilled-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await submitButton(page).click()
      await expect(page).toHaveURL(/\/purchase-orders\/shortages\?view=make&order=wo-3$/)
      const transfer = page.getByTestId('shortage-transfer')
      await expect(transfer).toContainText('2 angefragt aus Wien · TR-2026-0031')
      await expect(transfer.getByRole('link', { name: 'TR-2026-0031' })).toHaveAttribute('href', '/stock-transfers/transfer-31')
      await expect(page.getByRole('checkbox', { name: /BP-1/ })).not.toBeChecked()
      expect(posted).toEqual([
        {
          fromSiteId: WIEN.id,
          toSiteId: GRAZ.id,
          lines: [{ catalogItemId: 'cat-1', requestedQty: 2 }],
          neededBy,
          workshopOrderId: 'wo-3',
        },
      ])
      expect(errors).toEqual([])
      await testInfo.attach(`shortage-transfer-requested-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('a second request for the same part shows the open transfer first', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockTransferQueue(page, { open: [openTransfer('SHIPPED')] })
      await page.goto(MAKE_VIEW)
      await expect(page.getByTestId('shortage-transfer')).toContainText('2 unterwegs aus Wien · TR-2026-0031')
      await testInfo.attach(`shortage-transfer-shipped-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await transferButton(page).click()
      const hint = page.getByRole('dialog').getByTestId('transfer-already-open')
      await expect(hint).toContainText(text.transferAlreadyOpen)
      await expect(hint.getByRole('link', { name: 'TR-2026-0031' })).toBeVisible()
      await testInfo.attach(`shortage-transfer-already-open-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}

test.describe('AUT-3545: refused and empty states', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP)
  })

  test('a refused request is reported and no transfer appears on the line', async ({ page }, testInfo) => {
    await mockTransferQueue(page, { createStatus: 422 })
    await page.goto(MAKE_VIEW)
    await transferButton(page).click()
    await submitButton(page).click()
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    await expect(page.getByTestId('shortage-transfer')).toHaveCount(0)
    await testInfo.attach('shortage-transfer-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a part no other site has shows no transfer offer', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockQueue(page, [shortage])
    await page.goto(MAKE_VIEW)
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await expect(page.getByTestId('shortage-other-site')).toHaveCount(0)
    await expect(page.getByTestId('shortage-transfer')).toHaveCount(0)
    await testInfo.attach('shortage-no-other-site-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('Cmd+K offers Umlagern and opens the prefilled request', async ({ page }, testInfo) => {
    await mockTransferQueue(page)
    await page.goto(MAKE_VIEW)
    await expect(page.getByTestId('shortage-row')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill('umlagern')
    await page.getByRole('option', { name: 'Umlagern', exact: true }).click()
    const option = page.getByRole('option', { name: /BP-1.*aus Wien umlagern/ })
    await expect(option).toBeVisible()
    await testInfo.attach('shortages-cmdk-transfer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await option.click()
    await expect(page.getByRole('dialog').locator('#transfer-workshop-order')).toContainText('WO-2026-0003')
  })

  /** AUT-2784: two windows work the same list; the second order names the existing one. */
  for (const { width, size } of [{ width: 1280, size: DESKTOP }, { width: 375, size: PHONE }]) {
    test(`WHEN a second window orders an already ordered part THEN part, job and order link are named and other lines stay selected (de-${width})`, async ({ page, context }, testInfo) => {
      const taken = { ...shortage, workshopTaskLineItemId: 'line-taken', itemNo: 'SP-1029-VOL', description: 'Zündkerze', workshopOrderNumber: 'WO-2026-0061' }
      const free = { ...shortage, workshopTaskLineItemId: 'line-free', itemNo: 'AF-1030-AUD', description: 'Luftfilter' }
      let rows: unknown[] = [taken, free]
      let orders = 0
      const second = await context.newPage()
      const refused = { status: 409, urlSuffix: '/api/parts-requisitions/order' }
      const errors = [trackErrors(page), trackErrors(second, refused)]
      for (const window of [page, second]) {
        await mockShell(window)
        await window.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
          route.fulfill(json({ data: rows, meta: { total: rows.length, page: 1, pageSize: 1, pageCount: 1 } })),
        )
        await window.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
        await window.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
          orders += 1
          if (orders === 1) {
            rows = [free]
            await route.fulfill(json(orderedPo, 201))
            return
          }
          const line = { itemNo: 'SP-1029-VOL', workshopOrderNumber: 'WO-2026-0061', orderNumber: 'PO-2026-0007' }
          await route.fulfill(json({ statusCode: 409, code: 'SHORTAGE_ALREADY_ORDERED', ...line, params: line, alreadyOrdered: [{ ...line, purchaseOrderId: 'po-7' }] }, 409))
        })
        await window.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(orderedPo)))
        await window.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
        await window.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
        await window.setViewportSize(size)
        await window.goto(MAKE_VIEW)
        await expect(window.getByTestId('shortage-row')).toHaveCount(2)
        await pickVendor(window)
        await tickAll(window)
      }

      await page.getByRole('checkbox', { name: /AF-1030-AUD/ }).click()
      await page.getByRole('button', { name: text.order }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/po-shortage$/)

      await second.bringToFront()
      await second.getByRole('button', { name: text.order }).click()
      const notice = second.getByTestId('already-ordered')
      await expect(notice).toContainText('SP-1029-VOL für WO-2026-0061 ist schon bestellt')
      await expect(notice).toContainText(text.ownOrderNotCreated)
      await expect(notice).toBeInViewport()
      const link = notice.getByRole('link', { name: 'PO-2026-0007' })
      await expect(link).toHaveAttribute('href', '/purchase-orders/po-7')
      await expect.poll(heightOf(link)).toBeGreaterThanOrEqual(44)
      await expect(second.getByTestId('shortage-row')).toHaveCount(1)
      await expect(second.getByRole('checkbox', { name: /AF-1030-AUD/ })).toBeChecked()
      await expect(second.getByRole('button', { name: text.order })).toBeEnabled()
      await expectNoPageScroll(second)
      await testInfo.attach(`shortages-already-ordered-second-window-de-${width}`, { body: await second.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors.flat()).toEqual([])
    })
  }
})

/** AUT-2781: the default view bundles the lines of all vehicle makes into one order per vendor. */
const bundleVendor = createMockVendor({ id: 'vendor-bundle', name: 'Großhandel Ost', supportedBrands: [{ id: 9, name: 'Audi' }] as never })
const airFilter = (lineId: string, order: string, make: string, brandId: number, plate: string, day: string) => ({
  ...shortage,
  workshopOrderId: `id-${order}`,
  workshopOrderNumber: order,
  workshopTaskLineItemId: lineId,
  itemNo: 'AF-1030-AUD',
  description: 'Luftfilter',
  vehicleMake: make,
  vehicleMakeBrandId: brandId,
  plate,
  scheduledStartAt: `2026-12-${day}T08:00:00.000Z`,
  catalogItemBrandId: 9,
  catalogItemBrandName: 'Audi',
})
const threeMakes = [
  airFilter('line-vw', 'WO-2026-0011', 'VW', 7, 'W-1001A', '09'),
  airFilter('line-audi', 'WO-2026-0012', 'Audi', 9, 'W-1002B', '10'),
  airFilter('line-skoda', 'WO-2026-0013', 'Skoda', 11, 'W-1003C', '11'),
]
const bundledPo = createMockPurchaseOrder({
  id: 'po-bundle',
  order_number: 'PO-2026-0050',
  status: 'DRAFT',
  vendor_id: bundleVendor.id,
  vendor: bundleVendor,
  items: threeMakes.map((line, index) => ({
    id: `item-${index}`,
    catalog_item_id: 'cat-1',
    quantity: 1,
    quantity_received: 0,
    unit_cost: '42.50',
    catalog_item: { sku: line.itemNo, name: line.description },
    job_reservation: {
      ...jobReservation,
      workshopOrderId: line.workshopOrderId,
      workshopOrderNumber: line.workshopOrderNumber,
      plate: line.plate,
      scheduledStartAt: line.scheduledStartAt,
    },
  })) as never,
})

/** The open draft before the append: one line of an earlier job. */
const draftPo = {
  ...bundledPo,
  items: [{
    ...bundledPo.items[0]!,
    id: 'item-existing',
    job_reservation: { ...jobReservation, workshopOrderId: 'id-WO-2026-0009', workshopOrderNumber: 'WO-2026-0009', plate: 'W-0909Z', scheduledStartAt: '2026-12-08T08:00:00.000Z' },
  }],
}
const extendedPo = { ...bundledPo, items: [...draftPo.items, ...bundledPo.items] }

async function mockBundle(page: Page, options: { drafts?: boolean; orderStatus?: number } = {}) {
  const posts: unknown[] = []
  // With a draft, the order page shows its one line until the append was posted.
  const orderAfterPost = options.drafts ? extendedPo : bundledPo
  await mockShell(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) =>
    route.fulfill(json({ data: threeMakes, meta: { total: 3, page: 1, pageSize: 3, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([bundleVendor]))))
  if (options.drafts) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), (route) => route.fulfill(json(createMockListResponse([draftPo]))))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), async (route) => {
    posts.push(route.request().postDataJSON())
    await route.fulfill(options.orderStatus ? json({ statusCode: options.orderStatus, message: 'no longer a draft' }, options.orderStatus) : json(orderAfterPost, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-bundle'), (route) => route.fulfill(json(posts.length ? orderAfterPost : draftPo)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-bundle/unbilled-receipts'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-bundle/receipts'), (route) => route.fulfill(json([])))
  return posts
}

const bundledItems = threeMakes.map((line) => ({ workshopTaskLineItemId: line.workshopTaskLineItemId, quantity: 1, unitCost: 42.5 }))

for (const [width, viewport] of [['1280', DESKTOP], ['375', PHONE]] as const) {
  test.describe(`AUT-2781: one order per vendor (${width})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
    })

    test('parts of three makes become exactly one order, each line with job, plate and appointment', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await mockBundle(page)
      await page.goto('/purchase-orders/shortages')

      await expect(page.getByTestId('shortage-group')).toHaveCount(1)
      await expect(page.getByRole('heading', { name: 'Großhandel Ost' })).toBeVisible()
      await expect(page.getByTestId('shortage-row')).toHaveCount(3)
      await expectNoPageScroll(page)
      if (width === '375') {
        for (const name of [text.byVendor, text.byMake]) {
          await expect.poll(heightOf(page.getByRole('radio', { name }))).toBeGreaterThanOrEqual(44)
        }
      }
      await testInfo.attach(`shortages-by-vendor-bundled-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await tickAll(page)
      await page.getByRole('button', { name: text.order }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/po-bundle$/)
      // Phone renders line cards, desktop a table; only the visible one counts.
      const jobs = page.getByTestId('job-reservation').filter({ visible: true })
      await expect(jobs).toHaveCount(3)
      await expect(jobs.nth(0)).toContainText('für WO-2026-0011 · W-1001A · Termin 09.12.')
      await expect(jobs.nth(2)).toContainText('für WO-2026-0013 · W-1003C · Termin 11.12.')
      expect(posts).toEqual([{ vendorId: 'vendor-bundle', items: bundledItems }])
      expect(errors).toEqual([])
      await testInfo.attach(`purchase-order-bundled-jobs-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test('an open draft of the vendor is offered and extended', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await mockBundle(page, { drafts: true })
      await page.goto('/purchase-orders/shortages')

      await page.getByRole('combobox', { name: text.draftLabel }).click()
      await page.getByRole('option', { name: 'PO-2026-0050 ergänzen' }).click()
      await tickAll(page)
      await expect(page.getByRole('button', { name: text.appendDraft })).toBeEnabled()
      await expectNoPageScroll(page)
      await testInfo.attach(`shortages-draft-offered-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('button', { name: text.appendDraft }).click()
      await expect(page).toHaveURL(/\/purchase-orders\/po-bundle$/)
      await expect(page.getByRole('heading', { name: 'PO-2026-0050' })).toBeVisible()
      // The line already on the draft plus the three appended ones.
      const jobs = page.getByTestId('job-reservation').filter({ visible: true })
      await expect(jobs).toHaveCount(4)
      await expect(jobs.nth(0)).toContainText('WO-2026-0009')
      await expect(jobs.nth(3)).toContainText('WO-2026-0013')
      await expect(page.getByText('Bestellung PO-2026-0050 ergänzt')).toBeVisible()
      await expect(page.locator('[data-sonner-toast][data-mounted="true"]').first()).toBeVisible()
      expect(posts).toEqual([{ vendorId: 'vendor-bundle', purchaseOrderId: 'po-bundle', items: bundledItems }])
      expect(errors).toEqual([])
      await testInfo.attach(`shortages-draft-extended-de-${width}`, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' })
    })
  })
}

test('AUT-2781: a draft sent in the meantime is refused and the lines stay', async ({ page }, testInfo) => {
  await mockBundle(page, { drafts: true, orderStatus: 409 })
  await page.setViewportSize(DESKTOP)
  await page.goto('/purchase-orders/shortages')
  await page.getByRole('combobox', { name: text.draftLabel }).click()
  await page.getByRole('option', { name: 'PO-2026-0050 ergänzen' }).click()
  await tickAll(page)
  await page.getByRole('button', { name: text.appendDraft }).click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
  await expect(page.getByTestId('shortage-row')).toHaveCount(3)
  await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
  await testInfo.attach('shortages-draft-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2781: "Nach Marke" keeps one card per vehicle make', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockBundle(page)
  await page.setViewportSize(DESKTOP)
  await page.goto('/purchase-orders/shortages')
  await page.getByRole('radio', { name: text.byMake }).click()
  await expect(page.getByTestId('shortage-group')).toHaveCount(3)
  await expect(page).toHaveURL(/view=make$/)
  await testInfo.attach('shortages-by-make-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('AUT-4593: a part of a cancelled job is listed and its cancellation requested on a phone', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const posts: unknown[] = []
  const entry = {
    purchaseOrderItemId: 'item-1',
    purchaseOrderId: 'po-shortage',
    purchaseOrderNumber: 'PO-2026-0042',
    vendorName: 'Teile Nord',
    sku: 'BP-1',
    partName: 'Bremsbeläge vorne',
    quantity: '1',
    unit: 'pcs',
    state: 'OPEN',
    sent: true,
    abandoned: true,
    origin: { type: 'WORKSHOP', id: 'wo-3', number: 'WO-2026-0003' },
    wish: 'CANCEL',
    expectedDate: null,
    channel: null,
    contactName: null,
    requestedAt: null,
    costAmount: null,
    costNote: null,
  }
  // A second part whose cancellation is already with the supplier: it waits for the answer.
  const requested = {
    ...entry,
    purchaseOrderItemId: 'item-2',
    sku: 'OF-1',
    partName: 'Ölfilter',
    state: 'REQUESTED',
    wish: null,
    channel: 'PHONE',
    contactName: 'Frau Huber',
  }
  await mockQueue(page, [])
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations'), (route) => route.fulfill(json([entry, requested])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/item-1/request-draft'), (route) =>
    route.fulfill(
      json({
        channel: 'EMAIL',
        recipientEmail: 'teile@nord.example',
        text: 'Storno BP-1',
        waitingJobs: [{ workshopTaskLineItemId: 'line-9', orderNumber: 'WO-2026-0009' }],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/item-1/request'), async (route) => {
    posts.push(route.request().postDataJSON())
    await route.fulfill(json({}, 201))
  })
  await page.setViewportSize(PHONE)

  await page.goto('/purchase-orders/shortages')
  const card = page.getByTestId('part-cancellations')
  await expect(card).toContainText('WO-2026-0003')
  await expectNoPageScroll(page)
  await testInfo.attach('part-cancellations-list-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  const dialog = page.getByRole('dialog')
  await card.getByRole('button', { name: DE_FINANCE.partCancellation.reassign }).click()
  await expect(dialog).toContainText('WO-2026-0009')
  await testInfo.attach('part-cancellation-waiting-jobs-de-375', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await card.getByRole('button', { name: DE_FINANCE.partCancellation.confirmed }).click()
  await expect(dialog.getByRole('textbox', { name: DE_FINANCE.partCancellation.cost })).toBeVisible()
  await testInfo.attach('part-cancellation-answer-de-375', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await card.getByRole('button', { name: DE_FINANCE.partCancellation.request }).click()
  await expect(dialog.getByRole('textbox')).toHaveValue('teile@nord.example')
  await testInfo.attach('part-cancellation-request-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await dialog.getByRole('button', { name: DE_FINANCE.partCancellation.send }).click()
  await expect(dialog).toBeHidden()
  expect(posts).toEqual([{ channel: 'EMAIL', language: 'de', recipientEmail: 'teile@nord.example' }])
  expect(errors).toEqual([])
})

test('AUT-3293: WHEN a sent job line is cancelled from the order THEN the reason goes with the request (de-375)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const posts: unknown[] = []
  const sentPo = { ...orderedPo, status: 'SENT', sent_at: '2026-01-05T08:00:00.000Z' }
  const entry = {
    purchaseOrderItemId: 'item-1',
    purchaseOrderId: 'po-shortage',
    purchaseOrderNumber: 'PO-2026-0042',
    vendorName: 'Teile Nord',
    sku: 'BP-1',
    partName: 'Bremsbeläge vorne',
    quantity: '1',
    unit: 'pcs',
    state: 'OPEN',
    sent: true,
    abandoned: false,
    origin: { type: 'WORKSHOP', id: 'wo-3', number: 'WO-2026-0003' },
    wish: null,
    expectedDate: null,
    channel: null,
    contactName: null,
    requestedAt: null,
    costAmount: null,
    costNote: null,
    reason: null,
  }
  await mockShell(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage'), (route) => route.fulfill(json(sentPo)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-shortage/receipts'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations'), (route) => route.fulfill(json([entry])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/item-1/request-draft'), (route) =>
    route.fulfill(json({ channel: 'EMAIL', recipientEmail: 'teile@nord.example', text: 'Storno BP-1', waitingJobs: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/part-cancellations/item-1/request'), async (route) => {
    posts.push(route.request().postDataJSON())
    await route.fulfill(json({}, 201))
  })
  await page.setViewportSize(PHONE)

  await page.goto('/purchase-orders/po-shortage')
  await page.getByTestId('po-line-card').getByRole('button', { name: DE_FINANCE.partCancellation.lineCancel }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(DE_FINANCE.partCancellation.reason).fill('Kunde verzichtet')
  await expectNoPageScroll(page)
  await testInfo.attach('purchase-order-line-cancel-dialog-de-375', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })

  await dialog.getByRole('button', { name: DE_FINANCE.partCancellation.send }).click()
  await expect(dialog).toBeHidden()
  expect(posts).toEqual([{ channel: 'EMAIL', language: 'de', reason: 'Kunde verzichtet', recipientEmail: 'teile@nord.example' }])
  expect(errors).toEqual([])
})

test('AUT-4406: WHEN the page is opened from an order THEN only its lines are listed and ticked, and the button counts them (de-375)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const second = { ...shortage, workshopTaskLineItemId: 'line-2', itemNo: 'OF-1', description: 'Ölfilter' }
  const otherOrder = { ...shortage, workshopOrderId: 'wo-8', workshopOrderNumber: 'WO-2026-0008', workshopTaskLineItemId: 'line-8', itemNo: 'AF-1030-AUD', description: 'Luftfilter' }
  await mockQueue(page, [shortage, second, otherOrder], [vendor])
  await page.setViewportSize(PHONE)
  await page.goto('/purchase-orders/shortages?order=wo-3')

  const main = page.getByRole('main')
  await expect(main.getByText('Nur Auftrag WO-2026-0003')).toBeVisible()
  await expect(main.getByRole('link', { name: 'Alle Aufträge' })).toBeVisible()
  await expect(main.getByRole('searchbox', { name: 'Teilebedarf durchsuchen' })).toBeVisible()
  await expect(page.getByTestId('shortage-row')).toHaveCount(2)
  await expect(page.getByRole('checkbox', { name: /BP-1/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /OF-1/ })).toBeChecked()
  await expect(groupBox(page)).toBeChecked()
  await expect(page.getByRole('button', { name: 'Bestellen (2)' })).toBeEnabled()
  await expectNoPageScroll(page)
  await testInfo.attach('parts-demand-order-filter-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test.describe('AUT-3142: refill stock below the minimum', () => {
  test('WHEN the tab "Lager auffüllen" is opened on a phone THEN vendor, quantity and order button fit the screen', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockQueue(page, [], [vendor])
    await page.route(AutoCorePage.apiRouteMatcher('/api/parts-replenishment'), (route) =>
      route.fulfill(
        json([
          {
            catalogItemId: 'cat-oil',
            sku: 'OF-1007-MAH',
            name: 'Ölfilter',
            unit: 'pcs',
            brandId: null,
            brandName: null,
            available: 1,
            onOrder: 0,
            minStock: 5,
            refillTo: 10,
            quantity: 9,
            suggestedUnitCost: '4.20',
            vendorCosts: [{ vendorId: vendor.id, unitCost: '4.20' }],
            vendorHistory: [],
            brandHasVendor: true,
          },
        ]),
      ),
    )
    await page.setViewportSize(PHONE)

    await page.goto('/purchase-orders/shortages')
    await page.getByRole('tab', { name: text.refill.tab }).click()

    const card = page.getByTestId('refill-group')
    await expect(card.getByRole('heading', { name: 'Teile Nord' })).toBeVisible()
    await expect(card.getByRole('textbox', { name: /OF-1007-MAH/ })).toHaveValue('9')
    await expect(card.getByRole('button', { name: text.order })).toBeEnabled()
    await expectNoPageScroll(page)
    await testInfo.attach('refill-stock-tab-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
