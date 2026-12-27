import { test, expect, type Locator, type Page } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import { DE_STATUS } from './helpers/de-enums'
import { DE_INVENTORY } from './helpers/de-inventory'
import { collectFlowErrors, trackFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { watchForErrors } from './utils/hr-employee-mocks'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { contentClippedByAncestor, controlsShorterThan44, expectNoPageScroll, pageOverflow } from './utils/phone-layout'
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockStockTransfer,
  createMockVendor,
} from './utils/mock-factories'

const deCommonDataTable = deCommon.dataTable
const FROM_SITE_ID = 'site-from'
const TO_SITE_ID = 'site-to'
const TRANSFER_ID = 'transfer-dest-only-1'
const CATALOG_ITEM_ID = 'catalog-1'

test.describe('Stock Transfers — destination-only request and cancel', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the active site is Graz and the create dialog opens at ${width}px THEN to shows Graz, from shows Vienna, and swap reverses without errors`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), GRZ_SITE_ID)
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
      )
      // The workshop order picker of the create dialog (AUT-1670) loads the bays.
      await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) }),
      )

      const errors = trackErrors(page)
      const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
      await corePage.navigate('/stock-transfers')
      await corePage.createButton.click()

      const from = page.locator('#transfer-from-site')
      const to = page.locator('#transfer-to-site')
      await expect(to).toHaveText('Graz Workshop (GRZ)')
      await expect(from).toHaveText('Vienna Workshop (MAIN)')
      await testInfo.attach(`transfer-create-prefilled-sites-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const swap = page.getByRole('button', { name: DE_INVENTORY.stockTransfers.create.swapSites })
      expect((await swap.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await swap.click()
      await expect(to).toHaveText('Vienna Workshop (MAIN)')
      await expect(from).toHaveText('Graz Workshop (GRZ)')
      await testInfo.attach(`transfer-create-swapped-sites-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('creates a request without source bins and cancels it', async ({ page }) => {
    let transfer = createMockStockTransfer({
      id: TRANSFER_ID,
      transferNumber: 'TR-2026-0042',
      fromSiteId: FROM_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: TO_SITE_ID,
      toSiteName: 'München',
      status: 'REQUESTED',
      version: 1,
      requestedByUserId: 'e2e-test-user',
      requestedByMe: true,
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '2.000',
          approvedQty: '0.000',
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: TO_SITE_ID,
            code: 'MUC',
            name: 'München',
            legalEntityId: 'entity-1',
            legalEntityName: 'DE GmbH',
          },
        ]),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: FROM_SITE_ID,
            code: 'VIE',
            name: 'Wien',
            legalEntityId: 'entity-1',
            legalEntityName: 'DE GmbH',
          },
          {
            id: TO_SITE_ID,
            code: 'MUC',
            name: 'München',
            legalEntityId: 'entity-1',
            legalEntityName: 'DE GmbH',
          },
        ]),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() || '{}')
        expect(body.fromSiteId).toBe(FROM_SITE_ID)
        expect(body.toSiteId).toBe(TO_SITE_ID)
        expect(body.lines[0].sourceLocationId).toBeUndefined()
        transfer = {
          ...transfer,
          ...body,
          id: TRANSFER_ID,
          transferNumber: transfer.transferNumber,
          status: 'REQUESTED',
          version: 1,
        }
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(transfer),
        })
        return
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(transfer),
        })
      },
    )

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/cancel`),
      async (route) => {
        transfer = {
          ...transfer,
          status: 'CANCELLED',
          version: 2,
          cancelReason: 'No longer needed',
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(transfer),
        })
      },
    )

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockInventoryItem({
              id: CATALOG_ITEM_ID,
              sku: 'FILTER-01',
              name: 'Oil Filter',
            }),
          ]),
        ),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })

    const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
    await corePage.navigate('/stock-transfers')

    await expect(page.getByRole('heading', { name: DE_INVENTORY.stockTransfers.list.title, exact: true })).toBeVisible()
    await corePage.createButton.click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.fromSite).click()
    await page.getByRole('option', { name: /Wien/ }).click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.toSite).click()
    await page.getByRole('option', { name: /München/ }).click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.addParts).fill('FILTER')
    await page.getByRole('option', { name: 'FILTER-01' }).click()

    await expect(page.getByLabel(DE_INVENTORY.stockTransfers.create.sourceBinOptional)).toHaveCount(0)

    await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()

    await expect(page).toHaveURL(`/stock-transfers/${TRANSFER_ID}`)
    await expect(page.getByRole('heading', { name: 'TR-2026-0042' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'TR-2026-0042' }).locator('span')).toHaveText(
      DE_STATUS.REQUESTED,
    )

    await page.getByRole('button', { name: DE_INVENTORY.actions.cancelTransferTrigger, exact: true }).click()
    await page.getByLabel(DE_INVENTORY.stockTransfers.detail.cancelDialog.reasonOptional).fill('No longer needed')
    await page.getByRole('button', { name: DE_INVENTORY.actions.cancelTransfer }).click()

    await expect(page.getByRole('heading', { name: 'TR-2026-0042' }).locator('span')).toHaveText(
      DE_STATUS.CANCELLED,
    )
  })
})

test.describe('Stock Transfers — cancel follows the requester, not the Firebase UID', () => {
  function destinationOnlyTransfer(id: string, requestedByMe: boolean) {
    return createMockStockTransfer({
      id,
      transferNumber: requestedByMe ? 'TR-2026-0007' : 'TR-2026-0008',
      fromSiteId: FROM_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: TO_SITE_ID,
      toSiteName: 'Graz',
      status: 'REQUESTED',
      version: 1,
      // A DB user id, not the session (Firebase) uid: the UI must rely on requestedByMe.
      requestedByUserId: requestedByMe ? '7c956d7e-929b-4f6d-ac6c-2ab83f7e3b25' : 'other-db-user-id',
      requestedByMe,
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '2.000',
          approvedQty: '0.000',
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })
  }

  async function openDetail(page: Page, transfer: ReturnType<typeof destinationOnlyTransfer>) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: TO_SITE_ID, code: 'GRZ', name: 'Graz', legalEntityId: 'e1', legalEntityName: 'GmbH' }]),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${transfer.id}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfer) })
    })
    await page.goto(`/stock-transfers/${transfer.id}`)
    await expect(page.getByRole('heading', { name: new RegExp(transfer.transferNumber) })).toBeVisible()
  }

  test('WHEN the requester opens an own REQUESTED transfer THEN Stornieren is offered', async ({ page }, testInfo) => {
    await openDetail(page, destinationOnlyTransfer('transfer-own-1', true))
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.cancelTransferTrigger, exact: true })).toBeVisible()
    await testInfo.attach('stock-transfer-own-request-cancel-offered-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a destination member opens a foreign REQUESTED transfer THEN no cancel action is offered', async ({ page }, testInfo) => {
    await openDetail(page, destinationOnlyTransfer('transfer-foreign-1', false))
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.cancelTransferTrigger, exact: true })).toHaveCount(0)
    await testInfo.attach('stock-transfer-foreign-request-no-cancel-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

const MAIN_SITE_ID = 'site-main'
const GRZ_SITE_ID = 'site-grz'
const MAIN_BIN_ID = 'bin-main-a1'
const MAIN_GRZ_TRANSFER_ID = 'transfer-main-grz-1'
const MAIN_GRZ_SITES = [
  {
    id: MAIN_SITE_ID,
    code: 'MAIN',
    name: 'Vienna Workshop',
    legalEntityId: 'entity-1',
    legalEntityName: 'Default GmbH',
  },
  {
    id: GRZ_SITE_ID,
    code: 'GRZ',
    name: 'Graz Workshop',
    legalEntityId: 'entity-1',
    legalEntityName: 'Default GmbH',
  },
]

type CreateStockTransferBody = {
  fromSiteId: string
  toSiteId: string
  lines: Array<{ catalogItemId: string; requestedQty: number; sourceLocationId?: string }>
}

/**
 * AUT-466: same-GmbH submits between MAIN and GRZ answered 500 and left the
 * list empty. The API is stubbed here, so these cases pin the request the
 * dialog sends in each direction (with and without the optional source bin)
 * and that the created transfer opens its detail page.
 */
async function routeMainGrzTransfers(
  page: Page,
  options: {
    memberSiteIds: string[]
    onCreate: (body: CreateStockTransferBody) => void
  },
) {
  const siteName = (siteId: string) =>
    MAIN_GRZ_SITES.find((site) => site.id === siteId)?.name ?? ''
  let transfer: ReturnType<typeof createMockStockTransfer> | undefined

  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        MAIN_GRZ_SITES.filter((site) => options.memberSiteIds.includes(site.id)),
      ),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MAIN_GRZ_SITES),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        createMockListResponse([
          createMockInventoryItem({
            id: CATALOG_ITEM_ID,
            sku: 'FILTER-01',
            name: 'Oil Filter',
          }),
        ]),
      ),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: MAIN_BIN_ID, code: 'BIN-A1', name: 'Bin A1', type: 'bin', siteId: MAIN_SITE_ID },
      ]),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(transfer ? [transfer] : []),
      })
      return
    }

    const body = JSON.parse(route.request().postData() || '{}') as CreateStockTransferBody
    options.onCreate(body)
    transfer = createMockStockTransfer({
      id: MAIN_GRZ_TRANSFER_ID,
      transferNumber: 'TR-2026-0043',
      fromSiteId: body.fromSiteId,
      fromSiteName: siteName(body.fromSiteId),
      toSiteId: body.toSiteId,
      toSiteName: siteName(body.toSiteId),
      status: 'REQUESTED',
      version: 1,
      lines: body.lines.map((line, index) => ({
        id: `line-${index + 1}`,
        catalogItemId: line.catalogItemId,
        requestedQty: `${line.requestedQty}.000`,
        approvedQty: '0.000',
        shippedQty: '0.000',
        receivedQty: '0.000',
        returnedQty: '0.000',
        sourceLocationId: line.sourceLocationId ?? null,
        destLocationId: null,
      })),
    })
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(transfer),
    })
  })

  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${MAIN_GRZ_TRANSFER_ID}`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(transfer),
      })
    },
  )
}

test.describe('Stock Transfers — MAIN <-> GRZ (AUT-466)', () => {
  test('MAIN -> GRZ with the optional source bin on MAIN opens the new request', { tag: ['@golden-stock'] }, async ({
    page,
  }) => {
    const bodies: CreateStockTransferBody[] = []
    await routeMainGrzTransfers(page, {
      memberSiteIds: [MAIN_SITE_ID],
      onCreate: (body) => bodies.push(body),
    })

    const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
    await corePage.navigate('/stock-transfers')
    await corePage.createButton.click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.toSite).click()
    await page.getByRole('option', { name: /Graz Workshop \(GRZ\)/ }).click()
    await page.getByLabel(DE_INVENTORY.stockTransfers.create.fromSite).click()
    await page.getByRole('option', { name: /Vienna Workshop \(MAIN\)/ }).click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.addParts).fill('FILTER')
    await page.getByRole('option', { name: 'FILTER-01' }).click()

    const sourceBinLabel = DE_INVENTORY.stockTransfers.create.sourceBinAria.replace(
      '{{sku}}',
      'FILTER-01',
    )
    const sourceBin = page.getByRole('combobox', { name: sourceBinLabel })
    await expect(sourceBin).toBeVisible({ timeout: 15_000 })
    await sourceBin.click()
    await page.getByRole('option', { name: /BIN-A1/ }).click()

    await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()

    await expect(page).toHaveURL(`/stock-transfers/${MAIN_GRZ_TRANSFER_ID}`)
    await expect(page.getByRole('heading', { name: 'TR-2026-0043' })).toBeVisible()
    expect(bodies).toEqual([
      {
        fromSiteId: MAIN_SITE_ID,
        toSiteId: GRZ_SITE_ID,
        lines: [
          {
            catalogItemId: CATALOG_ITEM_ID,
            requestedQty: 1,
            sourceLocationId: MAIN_BIN_ID,
          },
        ],
      },
    ])
  })

  test('GRZ -> MAIN without a source bin sends no bin and opens the new request', async ({
    page,
  }) => {
    const bodies: CreateStockTransferBody[] = []
    await routeMainGrzTransfers(page, {
      memberSiteIds: [MAIN_SITE_ID],
      onCreate: (body) => bodies.push(body),
    })

    const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
    await corePage.navigate('/stock-transfers')
    await corePage.createButton.click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.toSite).click()
    await page.getByRole('option', { name: /Vienna Workshop \(MAIN\)/ }).click()
    await page.getByLabel(DE_INVENTORY.stockTransfers.create.fromSite).click()
    await page.getByRole('option', { name: /Graz Workshop \(GRZ\)/ }).click()

    await page.getByLabel(DE_INVENTORY.stockTransfers.create.addParts).fill('FILTER')
    await page.getByRole('option', { name: 'FILTER-01' }).click()

    await expect(
      page.getByLabel(DE_INVENTORY.stockTransfers.create.sourceBinAria.replace('{{sku}}', 'FILTER-01')),
    ).toHaveCount(0)
    await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()

    await expect(page).toHaveURL(`/stock-transfers/${MAIN_GRZ_TRANSFER_ID}`)
    await expect(page.getByRole('heading', { name: 'TR-2026-0043' })).toBeVisible()
    expect(bodies).toEqual([
      {
        fromSiteId: GRZ_SITE_ID,
        toSiteId: MAIN_SITE_ID,
        lines: [{ catalogItemId: CATALOG_ITEM_ID, requestedQty: 1 }],
      },
    ])
  })
})

const BIN_DETAIL_ID = 'transfer-bins-1'
const SOURCE_BIN_UUID = '5814c62c-1111-4000-8000-000000000001'
const DEST_BIN_UUID = '5814c62c-2222-4000-8000-000000000002'
const SOURCE_BIN = { code: 'QA-BIN-MAIN-01', name: 'Main Bin' }
const DEST_BIN = { code: 'QA-BIN-GRZ-01', name: 'Graz Bin' }

/**
 * AUT-909: the detail response carries the bin codes, and `/api/inventory/locations`
 * is deliberately empty — the other site's bins are not in the caller's own list, so
 * only the server-resolved codes can keep the table free of raw UUIDs.
 */
function completedTransferWithBins() {
  return createMockStockTransfer({
    id: BIN_DETAIL_ID,
    transferNumber: 'TR-2026-0001',
    fromSiteId: MAIN_SITE_ID,
    fromSiteName: 'Vienna Workshop',
    toSiteId: GRZ_SITE_ID,
    toSiteName: 'Graz Workshop',
    status: 'COMPLETED',
    version: 4,
    requestedByUserId: 'e2e-test-user',
    requestedByMe: true,
    lines: [
      {
        id: 'line-1',
        catalogItemId: CATALOG_ITEM_ID,
        requestedQty: '2.000',
        approvedQty: '2.000',
        shippedQty: '2.000',
        receivedQty: '2.000',
        returnedQty: '0.000',
        sourceLocationId: SOURCE_BIN_UUID,
        destLocationId: DEST_BIN_UUID,
        fromBinCode: SOURCE_BIN.code,
        fromBinName: SOURCE_BIN.name,
        toBinCode: DEST_BIN.code,
        toBinName: DEST_BIN.name,
      },
      {
        id: 'line-2',
        catalogItemId: 'catalog-2',
        requestedQty: '1.000',
        approvedQty: '1.000',
        shippedQty: '1.000',
        receivedQty: '1.000',
        returnedQty: '0.000',
        sourceLocationId: SOURCE_BIN_UUID,
        destLocationId: DEST_BIN_UUID,
        fromBinCode: SOURCE_BIN.code,
        fromBinName: SOURCE_BIN.name,
        toBinCode: DEST_BIN.code,
        toBinName: DEST_BIN.name,
      },
    ],
  })
}

/** The fulfilment line of a transfer, sized for the phone list row tests below. */
function binTransfer(
  status: 'APPROVED' | 'SHIPPED',
  quantities: { approved: string; shipped: string; received: string },
) {
  return createMockStockTransfer({
    id: BIN_DETAIL_ID,
    transferNumber: 'TR-2026-0001',
    fromSiteId: MAIN_SITE_ID,
    fromSiteName: 'Vienna Workshop',
    toSiteId: GRZ_SITE_ID,
    toSiteName: 'Graz Workshop',
    status,
    version: status === 'APPROVED' ? 2 : 3,
    requestedByUserId: 'e2e-test-user',
    requestedByMe: true,
    lines: [
      {
        id: 'line-1',
        catalogItemId: CATALOG_ITEM_ID,
        requestedQty: quantities.approved,
        approvedQty: quantities.approved,
        shippedQty: quantities.shipped,
        receivedQty: quantities.received,
        returnedQty: '0.000',
        sourceLocationId: SOURCE_BIN_UUID,
        destLocationId: DEST_BIN_UUID,
        fromBinCode: SOURCE_BIN.code,
        fromBinName: SOURCE_BIN.name,
        toBinCode: DEST_BIN.code,
        toBinName: DEST_BIN.name,
      },
    ],
  })
}

/** Bins the ship and receive selectors pick from; the line already points at both. */
const QA_BINS = [
  {
    id: SOURCE_BIN_UUID,
    code: SOURCE_BIN.code,
    name: SOURCE_BIN.name,
    type: 'bin',
    siteId: MAIN_SITE_ID,
  },
  { id: DEST_BIN_UUID, code: DEST_BIN.code, name: DEST_BIN.name, type: 'bin', siteId: GRZ_SITE_ID },
]

type PartLabelItem = { id: string; sku: string; name: string }

/** AUT-1679: the API returns each line's part number and name; mirror that in mocked transfers. */
function withPartLabels<T extends { lines: Array<{ catalogItemId?: string }> }>(
  transfer: T,
  items: PartLabelItem[],
): T {
  return {
    ...transfer,
    lines: transfer.lines.map((line) => {
      const item = items.find((entry) => entry.id === line.catalogItemId)
      return { ...line, sku: item?.sku ?? null, name: item?.name ?? null }
    }),
  }
}

const DEFAULT_PART_ITEMS: PartLabelItem[] = [
  { id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' },
  { id: 'catalog-2', sku: 'BRAKE-02', name: 'Brake Pad' },
]

/** The article detail the receive form reads its default bins from (AUT-1283). */
async function routeItemDefaultBins(page: Page, defaultBinIds: string[] = []) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}`), (route) =>
    route.fulfill({
      json: {
        ...createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' }),
        default_locations: defaultBinIds.map((id) => ({ warehouse_root_id: null, location_id: id })),
      },
    }),
  )
}

async function routeTransferDetail(
  page: Page,
  transfer: ReturnType<typeof createMockStockTransfer>,
  options: {
    locations?: unknown[]
    activeSiteId?: string
    items?: unknown[]
    history?: unknown[] | 'error'
    defaultBinIds?: string[]
  } = {},
) {
  await routeItemDefaultBins(page, options.defaultBinIds)
  if (options.activeSiteId) {
    await page.addInitScript(
      (siteId) => window.localStorage.setItem('e2e-active-site-id', siteId),
      options.activeSiteId,
    )
  }

  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MAIN_GRZ_SITES),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        createMockListResponse(
          options.items ?? [
            createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' }),
            createMockInventoryItem({ id: 'catalog-2', sku: 'BRAKE-02', name: 'Brake Pad' }),
          ],
        ),
      ),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options.locations ?? []),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(withPartLabels(transfer, (options.items as PartLabelItem[] | undefined) ?? DEFAULT_PART_ITEMS)),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/history`), async (route) => {
    if (options.history === 'error') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options.history ?? []),
    })
  })

  const corePage = new AutoCorePage(page, '')
  await corePage.navigate(`/stock-transfers/${BIN_DETAIL_ID}`)
  await expect(
    page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).first(),
  ).toBeVisible()
}

async function routeBinDetail(page: Page) {
  await routeTransferDetail(page, completedTransferWithBins())
}

test.describe('Stock Transfer detail on a phone (AUT-909)', () => {
  test.use({ viewport: { width: 390, height: 900 } })

  async function expectListModeWithoutPageScroll(page: Page) {
    await expect(page.locator('[data-table-list="true"]')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  }

  test('positions use list mode, show bin codes and the page never scrolls sideways', async ({
    page,
  }) => {
    await routeBinDetail(page)

    await expectListModeWithoutPageScroll(page)
    await expect(page.getByText(SOURCE_BIN.code).first()).toBeVisible()
    await expect(page.getByText(DEST_BIN.code).first()).toBeVisible()
    await expect(page.locator('body')).not.toContainText(SOURCE_BIN_UUID)
    await expect(page.locator('body')).not.toContainText(DEST_BIN_UUID)

    // The narrowest phone width the layout must still fit.
    await page.setViewportSize({ width: 375, height: 812 })
    await expectListModeWithoutPageScroll(page)
  })
})

const detailCopy = DE_INVENTORY.stockTransfers.detail

/** The two phone sizes of the ticket: a large and a small phone. */
const PHONE_SIZES = [
  { width: 390, height: 900 },
  { width: 375, height: 812 },
] as const

/**
 * AUT-909 review round 2: the ship, receive and return controls of a phone list row must be reachable —
 * they used to sit inside the truncating subtitle and the shrinking status slot, which clipped them.
 */
test.describe('Stock Transfer fulfilment controls on a phone (AUT-909)', () => {
  async function expectRowControlsUsable(page: Page, row: Locator) {
    expect(await controlsShorterThan44(row), 'controls shorter than 44px').toEqual([])
    expect(await contentClippedByAncestor(row), 'controls clipped by an ancestor').toEqual([])
    for (const control of await row.locator('input, [role="combobox"]').all()) {
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeInViewport()
    }
    await expectNoPageScroll(page)
  }

  test('ships an approved transfer at 390x900 and 375x812', async ({ page }) => {
    for (const { width, height } of PHONE_SIZES) {
      await test.step(`ship controls are usable at ${width}x${height}`, async () => {
        await page.setViewportSize({ width, height })
        await routeTransferDetail(
          page,
          binTransfer('APPROVED', { approved: '4.000', shipped: '0.000', received: '0.000' }),
          { locations: QA_BINS, activeSiteId: MAIN_SITE_ID },
        )

        const row = page.locator('[data-table-row="true"]')
        await expect(row).toHaveCount(1)
        await expect(row.getByRole('combobox')).toBeVisible()
        await expect(
          row.getByText(detailCopy.summary.approved.replace('{{qty}}', '4')),
        ).toBeVisible()
        await expectRowControlsUsable(page, row)
        await expect(page.locator('body')).not.toContainText(SOURCE_BIN_UUID)
      })
    }
  })

  test('receives and returns a shipped transfer at 390x900 and 375x812', async ({ page }, testInfo) => {
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text())
    })
    page.on('pageerror', (error) => consoleErrors.push(error.message))
    page.on('response', (res) => {
      const isFlowApi = ['/api/stock-transfers', '/api/locations', '/api/me/sites'].some((path) => res.url().includes(path))
      if (isFlowApi && res.status() >= 400) {
        failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })
    for (const { width, height } of PHONE_SIZES) {
      await test.step(`receive and return controls are usable at ${width}x${height}`, async () => {
        await page.setViewportSize({ width, height })
        await routeTransferDetail(
          page,
          binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '1.000' }),
          { locations: QA_BINS, activeSiteId: GRZ_SITE_ID },
        )

        const row = page.locator('[data-table-row="true"]')
        await expect(row).toHaveCount(1)
        await expect(row.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toBeVisible()
        await expect(row.getByPlaceholder(detailCopy.returnQtyPlaceholder)).toBeVisible()
        await expect(row.getByRole('combobox')).toHaveCount(0)
        await expect(row.getByText(detailCopy.destinationFixed)).toBeVisible()
        await row.getByText(detailCopy.destinationFixed).scrollIntoViewIfNeeded()
        expect(consoleErrors).toEqual([])
        expect(failedResponses).toEqual([])
        await testInfo.attach(`stock-transfer-receive-dest-fixed-${width}`, {
          body: await row.screenshot(),
          contentType: 'image/png',
        })
        await expect(
          row.getByText(
            detailCopy.summary.shippedOutstanding
              .replace('{{shipped}}', '4')
              .replace('{{outstanding}}', '3'),
          ),
        ).toBeVisible()
        await expectRowControlsUsable(page, row)
      })
    }
  })
})

/** AUT-1283: the receive form is pre-filled for the normal case and flags missing values at the field. */
test.describe('Stock Transfer receive form (AUT-1283)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  const openLine = () => ({ destLocationId: null, toBinCode: null, toBinName: null })
  const shippedWithoutBin = () => {
    const transfer = binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '0.000' })
    return { ...transfer, lines: transfer.lines.map((line) => ({ ...line, ...openLine() })) }
  }

  test('WHEN the receive form opens THEN quantity is pre-filled and the default bin is chosen, and one click receives everything', async ({
    page,
  }, testInfo) => {
    const receiveBodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/receive`), async (route) => {
      receiveBodies.push(route.request().postDataJSON())
      await route.fulfill({ json: binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '4.000' }) })
    })
    await routeTransferDetail(page, shippedWithoutBin(), {
      locations: QA_BINS,
      activeSiteId: GRZ_SITE_ID,
      defaultBinIds: [DEST_BIN_UUID],
    })

    const row = page.locator('[data-table-row="true"]')
    await expect(row.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toHaveValue('4')
    await expect(row.getByRole('combobox')).toContainText(DEST_BIN.code)
    await testInfo.attach('stock-transfer-receive-prefilled-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()
    await expect.poll(() => receiveBodies.length).toBe(1)
    expect(receiveBodies[0]).toMatchObject({ lines: [{ id: 'line-1', receiveQty: 4, destLocationId: DEST_BIN_UUID }] })
  })

  test('WHEN no default bin exists and receive is clicked THEN the bin field is flagged, not only a toast', async ({
    page,
  }, testInfo) => {
    await routeTransferDetail(page, shippedWithoutBin(), { locations: QA_BINS, activeSiteId: GRZ_SITE_ID })

    const row = page.locator('[data-table-row="true"]')
    await expect(row.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toHaveValue('4')
    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()

    await expect(row.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true')
    await expect(row.getByRole('alert')).toHaveText(detailCopy.destinationBinRequired)
    await row.getByRole('alert').scrollIntoViewIfNeeded()
    await testInfo.attach('stock-transfer-receive-bin-missing-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/** AUT-1688: at tablet width the positions are cards, so the receive fields need no sideways scrolling. */
test.describe('Stock Transfer receive controls on a tablet (AUT-1688)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('WHEN a shipped transfer opens at 768px THEN receive and return fields are reachable, 44px high, and the table does not overflow', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text())
    })
    page.on('pageerror', (error) => consoleErrors.push(error.message))
    page.on('response', (res) => {
      if (res.url().includes('/api/stock-transfers') && res.status() >= 400) {
        failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })
    await routeTransferDetail(
      page,
      binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '1.000' }),
      { locations: QA_BINS, activeSiteId: GRZ_SITE_ID },
    )

    const row = page.locator('[data-table-row="true"]')
    await expect(row).toHaveCount(1)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(row.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toBeInViewport()
    await expect(row.getByPlaceholder(detailCopy.returnQtyPlaceholder)).toBeInViewport()
    await expect(row.getByText(detailCopy.destinationFixed)).toBeInViewport()
    // The destination InfoHint is a help icon, not a flow control, so it is exempt from the 44px rule.
    const shortControls = (await controlsShorterThan44(row)).filter(
      (entry) => !entry.startsWith(`button[${detailCopy.destinationFixedAria}]`),
    )
    expect(shortControls, 'controls shorter than 44px').toEqual([])
    await expectNoPageScroll(page)
    for (const name of [DE_INVENTORY.actions.receiveStock, DE_INVENTORY.actions.returnUnreceived]) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44)
    }
    expect(consoleErrors, 'console errors').toEqual([])
    expect(failedResponses, 'failed stock-transfer responses').toEqual([])
    await testInfo.attach('stock-transfer-receive-tablet-de-768', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/** AUT-1673: the ship source picker offers only bins that hold the article, with their quantity, preselected. */
test.describe('Stock Transfer ship source bins (AUT-1673)', () => {
  const STOCKED_BIN_ID = '5814c62c-3333-4000-8000-000000000003'
  const EMPTY_BIN_ID = '5814c62c-4444-4000-8000-000000000004'
  const SHIP_BINS = [
    { id: STOCKED_BIN_ID, code: 'WH-VIE-01-A01', name: 'Regal A, Fach 01', type: 'bin', siteId: MAIN_SITE_ID },
    { id: EMPTY_BIN_ID, code: 'WH-TIRE-01-GEN', name: 'General Bin', type: 'bin', siteId: MAIN_SITE_ID },
  ]

  async function routeShipTransfer(page: Page, stocks: unknown[]) {
    const flowErrors = trackFlowErrors(page)
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}/stock-by-location`),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stocks) })
      },
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' }),
        ),
      })
    })
    const transfer = binTransfer('APPROVED', { approved: '3.000', shipped: '0.000', received: '0.000' })
    transfer.lines[0] = { ...transfer.lines[0], sourceLocationId: null, fromBinCode: null, fromBinName: null }
    await routeTransferDetail(page, transfer, { locations: SHIP_BINS, activeSiteId: MAIN_SITE_ID })
    return flowErrors
  }

  const stockedRow = {
    location_id: STOCKED_BIN_ID,
    location_code: 'WH-VIE-01-A01',
    location_name: 'Regal A, Fach 01',
    quantity_on_hand: 8,
    quantity_reserved: 0,
    last_movement_at: null,
  }

  test('offers only the bin with stock, preselected and ready to ship at 390x900 and 375x812', async ({ page }, testInfo) => {
    for (const { width, height } of PHONE_SIZES) {
      await test.step(`stocked bin is preselected and the only option at ${width}x${height}`, async () => {
        await page.setViewportSize({ width, height })
        const flowErrors = await routeShipTransfer(page, [stockedRow])

        const combobox = page.locator('main [role=combobox]').first()
        await expect(combobox).toContainText('WH-VIE-01-A01')
        await expect(combobox).toContainText('8')
        await expect(page.getByRole('button', { name: DE_INVENTORY.actions.ship })).toBeEnabled()
        await combobox.click()
        await expect(page.getByRole('option')).toHaveCount(1)
        await expect(page.getByRole('option', { name: /General Bin/ })).toHaveCount(0)
        expect(flowErrors.consoleErrors).toEqual([])
        expect(flowErrors.failedResponses).toEqual([])
        await testInfo.attach(`ship-source-bin-with-stock-preselected-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  })

  test('shows an empty hint and blocks shipping when the article has no stock', async ({ page }, testInfo) => {
    await routeShipTransfer(page, [])

    await expect(page.locator('main [role=combobox]').first()).toContainText(detailCopy.noSourceStock)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.ship })).toBeDisabled()
    await testInfo.attach('ship-source-bin-no-stock-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

/** AUT-1680: the site hint carries a button that switches the active site without leaving the page. */
test.describe('Stock Transfer site switch hint (AUT-1680)', () => {
  for (const { width, height } of PHONE_SIZES) {
    test(`WHEN the receiving site is not active THEN the hint button switches there and the receive controls appear at ${width}x${height}`, { tag: ['@golden-auth'] }, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height })
      const errors = trackErrors(page)
      for (const path of ['/api/saved-views', '/api/workshop/resources']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
      }
      let patchedSiteId: string | null = null
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
        patchedSiteId = (route.request().postDataJSON() as { siteId: string }).siteId
        await page.evaluate((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), patchedSiteId)
        await route.fulfill({ json: { siteId: patchedSiteId } })
      })
      await routeTransferDetail(
        page,
        binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '0.000' }),
        { locations: QA_BINS, activeSiteId: MAIN_SITE_ID },
      )

      const switchButton = page.getByRole('button', {
        name: detailCopy.switchSiteAction.replace('{{site}}', 'Graz Workshop'),
      })
      await expect(switchButton).toBeVisible()
      await expect(page.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toHaveCount(0)
      expect((await switchButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)

      // Cmd+K offers the same switch while the hint is shown.
      await page.keyboard.press('ControlOrMeta+k')
      await expect(
        page
          .getByRole('dialog')
          .getByRole('option', { name: detailCopy.switchSiteAction.replace('{{site}}', 'Graz Workshop') }),
      ).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await testInfo.attach(`transfer-site-switch-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await switchButton.click()

      await expect(page.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toBeVisible()
      await expect(switchButton).toHaveCount(0)
      expect(patchedSiteId).toBe(GRZ_SITE_ID)
      await expect(page).toHaveURL(new RegExp(`/stock-transfers/${BIN_DETAIL_ID}$`))
      await testInfo.attach(`transfer-site-switched-receive-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})

test.describe('Stock Transfer detail at desktop width (AUT-909)', () => {
  test.use({ viewport: { width: 1400, height: 900 } })

  test('the positions table shows every column without cutting any off', async ({ page }, testInfo) => {
    await routeBinDetail(page)

    await expect(page.locator('[data-table-list="true"]')).toHaveCount(0)
    // The availability column only appears while the API sends source-site stock (AUT-1671).
    // Missing and lost appear only on transfers with a clarification (AUT-3542).
    const { available, missing, lost } = DE_INVENTORY.stockTransfers.detail.columns
    const columns = Object.values(DE_INVENTORY.stockTransfers.detail.columns).filter(
      (label) => ![available, missing, lost].includes(label),
    )
    const headers = page.getByRole('columnheader')
    await expect(headers).toHaveCount(9)

    const boxes = await headers.evaluateAll((cells) =>
      cells.map((cell) => {
        const box = cell.getBoundingClientRect()
        return { text: cell.textContent ?? '', left: box.left, right: box.right }
      }),
    )
    for (const box of boxes) {
      expect(box.left, box.text).toBeGreaterThanOrEqual(0)
      expect(box.right, box.text).toBeLessThanOrEqual(1400)
    }
    const labels = boxes.map((box) => box.text)
    for (const label of columns) {
      expect(labels.some((text) => text.includes(label))).toBe(true)
    }

    await expect(page.locator('body')).not.toContainText(SOURCE_BIN_UUID)
    await expect(page.getByText(`${SOURCE_BIN.code} — ${SOURCE_BIN.name}`).first()).toBeVisible()
    await expect(page.getByText(`${DEST_BIN.code} — ${DEST_BIN.name}`).first()).toBeVisible()
    await testInfo.attach('transfer-detail-columns-de-1400', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('Stock Transfer not-arrived clarification (AUT-3542)', () => {
  test.use({ viewport: { width: 375, height: 800 } })

  test('WHEN the source site starts writing off missing goods THEN the dialog asks for a reason first', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const base = binTransfer('SHIPPED', { approved: '2.000', shipped: '2.000', received: '0.000' })
    await routeTransferDetail(
      page,
      { ...base, returnReason: 'NOT_ARRIVED', lines: base.lines.map((line) => ({ ...line, missingQty: '2.000' })) },
      { activeSiteId: MAIN_SITE_ID },
    )

    await page.getByRole('button', { name: deInventory.actions.writeOffLoss }).click()
    const dialog = page.getByRole('alertdialog')
    const confirm = dialog.getByRole('button', { name: deInventory.actions.writeOffLoss })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(
      deInventory.stockTransfers.detail.clarification.blocker.noteMissing,
    )
    await expect.poll(heightOf(confirm)).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)

    await testInfo.attach('transfer-clarification-writeoff-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})

const LONG_PART_NAME = 'Bremsscheibe vorne belüftet Octavia III Kombi 288 mm Satz'
const LONG_BIN = { code: 'A-01-12-W-N3-HALLE-NORD', name: 'Fach 12 Winterreifen Kundenlager Halle Nord' }

/** A shipped transfer with `count` lines whose part and bin labels are long, as in the QA screenshot. */
function longLabelTransfer(count: number) {
  const base = binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '1.000' })
  return {
    ...base,
    lines: Array.from({ length: count }, (_, index) => ({
      ...base.lines[0],
      id: `line-${index}`,
      catalogItemId: `long-${index}`,
      fromBinCode: LONG_BIN.code,
      fromBinName: LONG_BIN.name,
      toBinCode: LONG_BIN.code,
      toBinName: LONG_BIN.name,
    })),
  }
}

const longItems = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    createMockInventoryItem({ id: `long-${index}`, sku: `BRK-${index}`, name: LONG_PART_NAME }),
  )

/** AUT-914: long part and bin labels used to widen the phone page to 495px and push the bottom nav off screen. */
test.describe('Stock Transfer detail with long labels (AUT-914)', () => {
  async function openLongTransfer(page: Page, size: { width: number; height: number }, count = 1) {
    await page.setViewportSize(size)
    await routeTransferDetail(page, longLabelTransfer(count), {
      locations: QA_BINS,
      activeSiteId: GRZ_SITE_ID,
      items: longItems(count),
    })
  }

  test('WHEN the page is open at 390px THEN the bottom nav stays visible', async ({ page }) => {
    await openLongTransfer(page, PHONE_SIZES[0])

    await test.step('the bottom nav stays visible and the page is not wider than the screen', async () => {
      const nav = page.getByRole('navigation', { name: deNav.phoneNav.aria })
      await expect(nav).toBeInViewport({ ratio: 1 })
      // The fixed nav spans the screen, so a page wider than the screen (the bug) leaves it shorter than the page and off-centre.
      const { navLeft, navRight, screen, pageWidth } = await nav.evaluate((node) => {
        const box = node.getBoundingClientRect()
        return {
          navLeft: box.left,
          navRight: box.right,
          screen: document.documentElement.clientWidth,
          pageWidth: document.documentElement.scrollWidth,
        }
      })
      expect(navLeft).toBe(0)
      expect(navRight).toBe(screen)
      expect(pageWidth).toBe(screen)
    })

    await test.step('a long part name wraps by words, not one letter per line', async () => {
      const name = page.locator('[data-table-row="true"]').getByText(LONG_PART_NAME)
      await expect(name).toBeVisible()
      const { height, lineHeight } = await name.evaluate((node) => ({
        height: node.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(node).lineHeight),
      }))
      // 59 characters at one letter per line would be ~59 lines; by words it stays within a few.
      expect(height / lineHeight).toBeLessThanOrEqual(4)
    })
  })

  test('WHEN the page opens at 1400px THEN all position columns are visible', async ({ page }, testInfo) => {
    await openLongTransfer(page, { width: 1400, height: 900 })
    const headers = page.getByRole('columnheader')
    await expect(headers).toHaveCount(9)
    const rights = await headers.evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().right))
    for (const right of rights) expect(right).toBeLessThanOrEqual(1400)
    await expectNoPageScroll(page)
    await testInfo.attach('stock-transfer-detail-columns-de-1400', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // 40 is past the table's page size of 25: the hidden pagination must not cut positions off.
  test('WHEN a transfer has many positions THEN every position renders without widening the page', async ({ page }) => {
    await openLongTransfer(page, PHONE_SIZES[1], 40)
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(40)
    await expectNoPageScroll(page)
  })
})

/** AUT-964: transfer receive settles without reload, guards double submit, and works at 375px in EN. */
test.describe('Stock Transfer receive settlement (AUT-964)', () => {
  async function setupShippedTransfer(
    page: Page,
    options: { receiveDelayMs?: number; refetchDelayMs?: number; uiLanguage?: 'de' | 'en' } = {},
  ) {
    let currentTransfer = binTransfer('SHIPPED', {
      approved: '4.000',
      shipped: '4.000',
      received: '1.000',
    })
    let receiveCalls = 0

    await page.addInitScript(
      ({ siteId, lang }) => {
        window.localStorage.setItem('e2e-active-site-id', siteId)
        if (lang) window.localStorage.setItem('acp:ui-language', lang)
      },
      { siteId: GRZ_SITE_ID, lang: options.uiLanguage },
    )

    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MAIN_GRZ_SITES),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' }),
          ]),
        ),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(QA_BINS),
      })
    })

    let getCalls = 0
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}`), async (route) => {
      getCalls += 1
      if (getCalls > 1 && options.refetchDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.refetchDelayMs))
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(withPartLabels(currentTransfer, DEFAULT_PART_ITEMS)),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/receive`),
      async (route) => {
        receiveCalls += 1
        if (options.receiveDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.receiveDelayMs))
        }
        currentTransfer = binTransfer('COMPLETED', {
          approved: '4.000',
          shipped: '4.000',
          received: '4.000',
        })
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentTransfer),
        })
      },
    )

    const corePage = new AutoCorePage(page, '')
    await corePage.navigate(`/stock-transfers/${BIN_DETAIL_ID}`)
    await expect(page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).first()).toBeVisible()

    return { getReceiveCalls: () => receiveCalls }
  }

  test('WHEN an ADMIN with active site GRZ receives the remaining qty on a shipped transfer and the server succeeds THEN, without reload, the page shows Abgeschlossen and Empfangen is not active', { tag: ['@golden-stock'] }, async ({
    page,
  }) => {
    await setupShippedTransfer(page)

    await page.getByPlaceholder(detailCopy.receiveQtyPlaceholder).fill('3')
    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()

    await expect(
      page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).locator('span'),
    ).toHaveText(DE_STATUS.COMPLETED)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true })).toHaveCount(0)
    await expect(page.getByPlaceholder(detailCopy.receiveQtyPlaceholder)).toHaveCount(0)
  })

  test('WHEN the success toast is visible THEN the query already reflects the server result, not Versendet / Empfangen 0', async ({
    page,
  }) => {
    await setupShippedTransfer(page, { refetchDelayMs: 250 })

    await page.getByPlaceholder(detailCopy.receiveQtyPlaceholder).fill('3')
    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()

    await expect(page.getByText(detailCopy.toast.received)).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).locator('span'),
    ).toHaveText(DE_STATUS.COMPLETED)
    const receivedCell = page.locator('tbody tr').first().locator('td').nth(4)
    await expect(receivedCell).toHaveText('4')
  })

  test('WHEN Empfangen is activated again after a successful receive THEN stock is not received a second time', { tag: ['@golden-stock'] }, async ({
    page,
  }) => {
    const { getReceiveCalls } = await setupShippedTransfer(page, { receiveDelayMs: 200 })

    await page.getByPlaceholder(detailCopy.receiveQtyPlaceholder).fill('3')
    const receiveBtn = page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true })
    await receiveBtn.click()
    await expect(receiveBtn).toBeDisabled()
    await receiveBtn.click({ force: true })

    await expect(page.getByText(detailCopy.toast.received)).toBeVisible()
    await expect(receiveBtn).toHaveCount(0)
    expect(getReceiveCalls()).toBe(1)
  })

  test('WHEN the same transfer and PO flows run at 375px in EN THEN pending, settled state and toasts remain usable', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setupShippedTransfer(page, { receiveDelayMs: 150, uiLanguage: 'en' })

    const receiveBtn = page.getByRole('button', { name: enInventory.actions.receiveStock, exact: true })
    const btnBox = (await receiveBtn.boundingBox())!
    expect(btnBox.height).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)

    await page.getByPlaceholder(enInventory.stockTransfers.detail.receiveQtyPlaceholder).fill('3')
    await receiveBtn.click()
    await expect(receiveBtn).toBeDisabled()
    await expect(receiveBtn).toHaveAttribute('aria-busy', 'true')

    const transferToast = page.getByText(enInventory.stockTransfers.detail.toast.received)
    await expect(transferToast).toBeVisible()
    expect((await transferToast.boundingBox())!.x).toBeGreaterThanOrEqual(0)
    await expect(
      page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).locator('span'),
    ).toHaveText(enEnums.status.COMPLETED)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)

    const PO_ID = 'po-en-375'
    const VENDOR_ID = 'vendor-en-375'
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: 'Nordstern Parts' })
    let currentPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: 'PO-2026-0375',
      status: 'SENT',
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [
        {
          id: 'item-1',
          catalog_item_id: 'cat-1',
          quantity: 5,
          quantity_received: 2,
          unit_cost: 12,
          catalog_item: { sku: 'TEST-SKU-1', name: 'Test Part' },
        },
      ],
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentPO),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 150))
        currentPO = {
          ...currentPO,
          status: 'COMPLETED',
          items: [{ ...currentPO.items[0], quantity_received: 5 }],
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentPO),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      },
    )

    await page.goto(`/purchase-orders/${PO_ID}`)
    await expect(page.getByRole('heading', { name: 'PO-2026-0375', exact: true })).toBeVisible()
    await expectNoPageScroll(page)

    const poReceiveBtn = page.getByRole('button', { name: enFinance.actions.receiveGoods })
    expect((await poReceiveBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await poReceiveBtn.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const qtyInput = dialog.getByRole('textbox', { name: /^Received quantity/ })
    expect((await qtyInput.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await qtyInput.fill('3')

    const confirmBtn = dialog.getByRole('button', { name: enFinance.actions.confirmReceipt })
    expect((await confirmBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await confirmBtn.click()
    await expect(confirmBtn).toBeDisabled()

    const poToast = page.getByText(enFinance.purchaseOrders.detail.toast.received)
    await expect(poToast).toBeVisible()
    expect((await poToast.boundingBox())!.x).toBeGreaterThanOrEqual(0)
    await expect(page.getByText(enEnums.status.COMPLETED, { exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('po-receive-completed-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Stock Transfers — Cmd+K action registry parity (AUT-706)', () => {
  test('WHEN Cmd+K opens on stock transfer detail at 1280 and 375 px THEN header actions appear and cancel opens the dialog', async ({ page }, testInfo) => {
    const id = 'transfer-cmdk-1'
    const transfer = createMockStockTransfer({
      id,
      transferNumber: 'TR-2026-0706',
      fromSiteId: FROM_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: TO_SITE_ID,
      toSiteName: 'München',
      status: 'APPROVED',
      version: 1,
      requestedByUserId: 'e2e-test-user',
      requestedByMe: true,
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '2.000',
          approvedQty: '2.000',
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })

    await page.addInitScript(
      (siteId) => window.localStorage.setItem('e2e-active-site-id', siteId),
      FROM_SITE_ID,
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: FROM_SITE_ID, code: 'VIE', name: 'Wien', legalEntityId: 'e1', legalEntityName: 'GmbH' }]),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${id}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfer) })
    })

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/stock-transfers/${id}`)
    await expect(page.getByRole('heading', { name: /TR-2026-0706/ })).toBeVisible()
    await expect(page.locator('[data-action-id="stockTransfer.cancel"]')).toBeVisible()
    await expect(page.locator('[data-action-id="stockTransfer.ship"]')).toBeDisabled()

    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog')
    await expect(palette.getByText(deNav.globalSearch.contextActions.heading)).toBeVisible()
    const shipOption = palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.ship) })
    const cancelOption = palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.cancelTransferTrigger) })
    await expect(shipOption).toBeDisabled()
    await expect(cancelOption).toBeEnabled()
    await testInfo.attach('stock-transfer-cmdk-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await cancelOption.click()
    const cancelDialog = page.getByRole('alertdialog')
    await expect(cancelDialog).toBeVisible()
    await testInfo.attach('stock-transfer-cancel-dialog-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await cancelDialog.getByRole('button', { name: DE_INVENTORY.actions.keepTransfer }).click()
    await expect(cancelDialog).toBeHidden()

    await page.setViewportSize({ width: 375, height: 812 })
    await page.keyboard.press('ControlOrMeta+k')
    const narrowPalette = page.getByRole('dialog')
    await expect(narrowPalette.getByText(deNav.globalSearch.contextActions.heading)).toBeVisible()
    await expect(narrowPalette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.ship) })).toBeDisabled()
    const narrowCancel = narrowPalette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.cancelTransferTrigger) })
    await expect(narrowCancel).toBeEnabled()
    await testInfo.attach('stock-transfer-cmdk-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await narrowCancel.click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await testInfo.attach('stock-transfer-cancel-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN Cmd+K opens for SALES on a requested transfer THEN approve and reject are absent from the header and the palette', async ({ page }, testInfo) => {
    const id = 'transfer-cmdk-sales'
    const transfer = createMockStockTransfer({
      id,
      transferNumber: 'TR-2026-0707',
      fromSiteId: FROM_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: TO_SITE_ID,
      toSiteName: 'München',
      status: 'REQUESTED',
      version: 1,
      requestedByUserId: 'e2e-test-user',
      requestedByMe: true,
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '2.000',
          approvedQty: '0.000',
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })

    await page.addInitScript((siteId) => {
      window.localStorage.setItem('e2e-active-role', 'SALES')
      window.localStorage.setItem('e2e-active-site-id', siteId)
    }, FROM_SITE_ID)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: FROM_SITE_ID, code: 'VIE', name: 'Wien', legalEntityId: 'e1', legalEntityName: 'GmbH' }]),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${id}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfer) })
    })

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/stock-transfers/${id}`)
    await expect(page.getByRole('heading', { name: /TR-2026-0707/ })).toBeVisible()
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.approve, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true })).toHaveCount(0)
    await expect(page.locator('[data-action-id="stockTransfer.cancel"]')).toBeVisible()

    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog')
    await expect(palette.getByText(deNav.globalSearch.contextActions.heading)).toBeVisible()
    await expect(palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.approve) })).toHaveCount(0)
    await expect(palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.reject) })).toHaveCount(0)
    await expect(palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.cancelTransferTrigger) })).toBeVisible()
    await testInfo.attach('stock-transfer-cmdk-sales-denied-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

/** AUT-1679: part number and name come with each position, independent of the catalog size. */
test.describe('Stock Transfer detail part labels (AUT-1679)', () => {
  const LARGE_CATALOG_ITEM_ID = '7aaab150-d05c-4349-b742-e3b69f39d4d7'

  async function openDetail(page: Page, size: { width: number; height: number }) {
    const inventoryRequests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/inventory') inventoryRequests.push(request.url())
    })
    await page.setViewportSize(size)
    await routeTransferDetail(
      page,
      createMockStockTransfer({
        id: BIN_DETAIL_ID,
        transferNumber: 'TR-2026-0001',
        fromSiteId: MAIN_SITE_ID,
        toSiteId: GRZ_SITE_ID,
        status: 'APPROVED',
        version: 2,
        requestedByUserId: 'e2e-test-user',
        requestedByMe: true,
        lines: [
          {
            id: 'line-1',
            catalogItemId: LARGE_CATALOG_ITEM_ID,
            requestedQty: '2.000',
            approvedQty: '2.000',
            shippedQty: '0.000',
            receivedQty: '0.000',
            returnedQty: '0.000',
            sourceLocationId: null,
            destLocationId: null,
          },
        ],
      }),
      {
        activeSiteId: MAIN_SITE_ID,
        // the catalog answer does not contain the transferred part (not among the first 200)
        items: [{ id: LARGE_CATALOG_ITEM_ID, sku: 'OF-1043-VOL', name: 'Oil Filter Volvo' }],
      },
    )
    return inventoryRequests
  }

  test('WHEN the part is not in the catalog answer THEN the position shows SKU and name, not the UUID, and no catalog is loaded (1280px and 375px)', async ({
    page,
  }, testInfo) => {
    for (const size of [
      { width: 1280, height: 900, label: '1280' },
      { width: 375, height: 800, label: '375' },
    ]) {
      await test.step(`part label without catalog at ${size.label}px`, async () => {
        const inventoryRequests = await openDetail(page, size)

        const row = page.locator('[data-table-row="true"]')
        await expect(row.getByText('OF-1043-VOL')).toBeVisible()
        await expect(row.getByText('Oil Filter Volvo')).toBeVisible()
        await expect(page.getByText(LARGE_CATALOG_ITEM_ID)).toHaveCount(0)
        expect(inventoryRequests.filter((url) => url.includes('pageSize=200'))).toEqual([])
        await expectNoPageScroll(page)
        await testInfo.attach(`stock-transfer-detail-part-label-de-${size.label}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  })
})

/** AUT-1681: who did which step and when, with names instead of IDs. */
test.describe('Stock Transfer detail history (AUT-1681)', () => {
  const copy = deInventory.stockTransfers.detail.history
  const line = (quantity: string) => ({ sku: 'OF-1043-VOL', name: 'Ölfilter', quantity })
  const events = [
    { id: 'requested', kind: 'REQUESTED', occurredAt: '2026-12-01T08:00:00.000Z', actorName: 'Ben Maier', reason: null, lines: [] },
    { id: 'approved', kind: 'APPROVED', occurredAt: '2026-12-01T09:00:00.000Z', actorName: 'Anna Huber', reason: null, lines: [] },
    { id: 'shipped', kind: 'SHIPPED', occurredAt: '2026-12-01T10:00:00.000Z', actorName: 'Anna Huber', reason: null, lines: [line('5.000')] },
    { id: 'received-0', kind: 'RECEIVED', occurredAt: '2026-12-02T10:00:00.000Z', actorName: 'Ben Maier', reason: null, lines: [line('2.000')] },
    { id: 'received-1', kind: 'RECEIVED', occurredAt: '2026-12-03T10:00:00.000Z', actorName: 'Ben Maier', reason: null, lines: [line('1.000')] },
    { id: 'returned-2', kind: 'RETURNED', occurredAt: '2026-12-04T10:00:00.000Z', actorName: 'Anna Huber', reason: null, lines: [line('2.000')] },
  ]
  const shipped = () =>
    createMockStockTransfer({
      id: BIN_DETAIL_ID,
      transferNumber: 'TR-2026-0001',
      fromSiteId: MAIN_SITE_ID,
      toSiteId: GRZ_SITE_ID,
      status: 'COMPLETED',
      version: 5,
      requestedByUserId: 'e2e-test-user',
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '5.000',
          approvedQty: '5.000',
          shippedQty: '5.000',
          receivedQty: '3.000',
          returnedQty: '2.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })

  for (const size of [
    { width: 1280, height: 900, label: '1280' },
    { width: 375, height: 800, label: '375' },
  ]) {
    test(`WHEN a transfer was approved, shipped, partly received and returned THEN every step shows name and time (${size.label}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size)
      await routeTransferDetail(page, shipped(), { activeSiteId: MAIN_SITE_ID, history: events })

      const card = page.getByTestId('transfer-history-RECEIVED').first()
      await card.scrollIntoViewIfNeeded()
      await expect(page.getByTestId('transfer-history-RECEIVED')).toHaveCount(2)
      await expect(page.getByTestId('transfer-history-APPROVED')).toContainText('Anna Huber')
      await expect(page.getByTestId('transfer-history-REQUESTED')).toContainText('Ben Maier')
      await expect(page.getByTestId('transfer-history-RETURNED')).toContainText('2 × OF-1043-VOL · Ölfilter')
      await expect(page.getByText(/[0-9a-f]{8}-[0-9a-f]{4}-/)).toHaveCount(0)
      // AUT-2558: names only, never an e-mail address.
      expect(await page.getByTestId('transfer-history-REQUESTED').locator('xpath=..').textContent()).not.toContain('@')
      await expectNoPageScroll(page)
      await testInfo.attach(`stock-transfer-history-steps-de-${size.label}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  for (const size of [
    { width: 1280, height: 900, label: '1280' },
    { width: 375, height: 800, label: '375' },
  ]) {
    test(`WHEN a step has no user name THEN the history shows System, never an e-mail (AUT-2558, ${size.label}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size)
      const nameless = events.map((event) => (event.id === 'approved' ? { ...event, actorName: null } : event))
      await routeTransferDetail(page, shipped(), { activeSiteId: MAIN_SITE_ID, history: nameless })

      const approved = page.getByTestId('transfer-history-APPROVED')
      await approved.scrollIntoViewIfNeeded()
      await expect(approved).toContainText(copy.actorUnknown)
      expect(await approved.locator('xpath=..').textContent()).not.toContain('@')
      await expectNoPageScroll(page)
      await testInfo.attach(`stock-transfer-history-system-de-${size.label}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN a return was announced and accepted as damaged THEN both steps show their own actor (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const returnSteps = [
      { id: 'return-announced-1', kind: 'RETURN_ANNOUNCED', occurredAt: '2026-12-04T10:00:00.000Z', actorName: 'Ben Maier', reason: null, lines: [line('2.000')] },
      { id: 'return_blocked-0', kind: 'RETURN_BLOCKED', occurredAt: '2026-12-05T10:00:00.000Z', actorName: 'Anna Huber', reason: null, lines: [line('2.000')] },
    ]
    await routeTransferDetail(page, shipped(), { activeSiteId: MAIN_SITE_ID, history: [...events.slice(0, 3), ...returnSteps] })

    const announced = page.getByTestId('transfer-history-RETURN_ANNOUNCED')
    const blocked = page.getByTestId('transfer-history-RETURN_BLOCKED')
    await expect(announced).toContainText(copy.steps.RETURN_ANNOUNCED)
    await expect(announced).toContainText('Ben Maier')
    await expect(blocked).toContainText(copy.steps.RETURN_BLOCKED)
    await expect(blocked).toContainText('Anna Huber')
    await expectNoPageScroll(page)
    await testInfo.attach('stock-transfer-history-return-steps-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the history is empty THEN the empty text is shown at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await routeTransferDetail(page, shipped(), { activeSiteId: MAIN_SITE_ID, history: [] })
    await expect(page.getByText(copy.empty)).toBeVisible()
    await testInfo.attach('stock-transfer-history-empty-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the history request fails THEN an error is shown and the positions stay usable at 375px', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await routeTransferDetail(page, shipped(), { activeSiteId: MAIN_SITE_ID, history: 'error' })
    await expect(page.getByRole('alert').filter({ hasText: deInventory.stockTransfers.errors.historyLoadFailed })).toBeVisible()
    await testInfo.attach('stock-transfer-history-error-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/** AUT-1671: a requested position the source site cannot cover (100 requested, 5 available). */
function shortStockRequest() {
  return createMockStockTransfer({
    id: BIN_DETAIL_ID,
    transferNumber: 'TR-2026-0001',
    fromSiteId: MAIN_SITE_ID,
    fromSiteName: 'Vienna Workshop',
    toSiteId: GRZ_SITE_ID,
    toSiteName: 'Graz Workshop',
    status: 'REQUESTED',
    version: 1,
    requestedByUserId: 'e2e-test-user',
    lines: [
      {
        id: 'line-1',
        catalogItemId: CATALOG_ITEM_ID,
        requestedQty: '100.000',
        approvedQty: '0.000',
        shippedQty: '0.000',
        receivedQty: '0.000',
        returnedQty: '0.000',
        sourceLocationId: null,
        destLocationId: null,
        availableQty: '5.000',
        availableByBin: [
          { locationId: SOURCE_BIN_UUID, code: SOURCE_BIN.code, name: SOURCE_BIN.name, qty: '5.000' },
        ],
      },
    ],
  })
}

test.describe('Stock Transfer approval checks the source stock (AUT-1671)', () => {
  const approveCopy = detailCopy.approveShortfall

  for (const { width, height } of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`shows the shortfall and asks before approving at ${width}px`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      })
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}/stock-by-location`),
        async (route) => {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
        },
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}`), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' })),
        })
      })
      await page.setViewportSize({ width, height })
      await routeTransferDetail(page, shortStockRequest(), { activeSiteId: MAIN_SITE_ID })

      const availability = page.getByTestId('line-availability')
      await expect(availability).toContainText('Nur 5 von 100 verfügbar')
      await expect(availability).toContainText(`${SOURCE_BIN.code}: 5`)
      await expectNoPageScroll(page)
      // Capture the positions card itself so the availability block is in the image at phone width too.
      await availability.evaluate((node) => node.scrollIntoView({ block: 'center' }))
      const positionsCard = page
        .getByRole('heading', { name: detailCopy.linesTitle })
        .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
      await testInfo.attach(`transfer-request-availability-short-de-${width}`, {
        body: await positionsCard.screenshot(),
        contentType: 'image/png',
      })

      let approveBody: Record<string, unknown> | null = null
      await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/approve`), async (route) => {
        approveBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(shortStockRequest()) })
      })

      await page.getByRole('button', { name: DE_INVENTORY.actions.approve }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText(approveCopy.title)
      await expect(dialog).toContainText('5 von 100 verfügbar')
      expect(approveBody).toBeNull()
      if (width < 768) expect(await controlsShorterThan44(dialog)).toEqual([])
      await testInfo.attach(`transfer-approve-shortfall-dialog-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('button', { name: approveCopy.partial }).click()
      await expect.poll(() => approveBody).toMatchObject({
        expectedVersion: 1,
        lines: [{ id: 'line-1', approvedQty: 5 }],
      })
      expect(flowErrors).toEqual([])
    })
  }
})

test.describe('Stock transfer partial approval (AUT-1672)', () => {
  function requestedTransfer(status: 'REQUESTED' | 'APPROVED', approved: string) {
    return createMockStockTransfer({
      id: BIN_DETAIL_ID,
      transferNumber: 'TR-2026-0001',
      fromSiteId: MAIN_SITE_ID,
      fromSiteName: 'Vienna Workshop',
      toSiteId: GRZ_SITE_ID,
      toSiteName: 'Graz Workshop',
      status,
      version: status === 'REQUESTED' ? 1 : 2,
      requestedByUserId: 'e2e-test-user',
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          requestedQty: '3.000',
          approvedQty: approved,
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })
  }

  for (const { width, height } of PHONE_SIZES) {
    test(`WHEN 3 are requested and 2 are approved at ${width}px THEN approve sends approvedQty 2 and the detail shows the partial approval`, { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text())
      })
      page.on('pageerror', (error) => consoleErrors.push(error.message))
      let approveBody: unknown = null
      let transfer = requestedTransfer('REQUESTED', '0.000')
      await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/approve`), async (route) => {
        approveBody = route.request().postDataJSON()
        transfer = requestedTransfer('APPROVED', '2.000')
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfer) })
      })
      await routeTransferDetail(page, transfer, { locations: QA_BINS, activeSiteId: MAIN_SITE_ID })
      // routeTransferDetail registered its own detail route first; the later one below wins for refetches.
      await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}`), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(withPartLabels(transfer, DEFAULT_PART_ITEMS)),
        })
      })

      const row = page.locator('[data-table-row="true"]')
      const qty = page.getByLabel(/Freigeben: FILTER-01/)
      await expect(qty).toHaveValue('3')
      await qty.fill('2')
      await expect(qty).toHaveValue('2')
      expect(await controlsShorterThan44(row)).toEqual([])
      await expectNoPageScroll(page)
      await qty.scrollIntoViewIfNeeded()
      await testInfo.attach(`partial-approval-input-de-${width}`, {
        body: await row.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('button', { name: DE_INVENTORY.actions.approve }).click()

      const toast = page.getByText(detailCopy.toast.approved).first()
      await expect(toast).toBeVisible()
      expect(approveBody).toEqual({ expectedVersion: 1, lines: [{ id: 'line-1', approvedQty: 2 }] })
      await expect(row.getByText(detailCopy.partialApproval)).toBeVisible()
      await expect(toast).toBeHidden({ timeout: 15000 })
      await row.getByText(detailCopy.partialApproval).scrollIntoViewIfNeeded()
      await testInfo.attach(`partial-approval-deviation-de-${width}`, {
        body: await row.screenshot(),
        contentType: 'image/png',
      })
      expect(consoleErrors).toEqual([])
    })
  }

  test('WHEN an approved transfer has less approved than requested THEN the list marks it next to the status at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), MAIN_SITE_ID)
    const partial = requestedTransfer('APPROVED', '2.000')
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([partial]) })
    })

    await new AutoCorePage(page, '').navigate('/stock-transfers')

    await expect(page.locator('main').getByText(DE_INVENTORY.stockTransfers.list.partialApproval)).toBeVisible()
    await testInfo.attach('partial-approval-list-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

/**
 * AUT-1665: status filter (default open) and the "Zu erledigen" view for the active site.
 */
test.describe('Stock transfer list filters (AUT-1665)', () => {
  const row = (id: string, number: string, status: 'REQUESTED' | 'APPROVED' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED') =>
    createMockStockTransfer({
      id,
      transferNumber: number,
      fromSiteId: MAIN_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: GRZ_SITE_ID,
      toSiteName: 'Graz',
      status,
      // A shipped transfer is a step for the destination only while goods are still open.
      ...(status === 'SHIPPED'
        ? { lines: [{ id: 'line-1', catalogItemId: 'catalog-1', requestedQty: '2.000', approvedQty: '2.000', shippedQty: '2.000', receivedQty: '0.000', returnedQty: '0.000', sourceLocationId: null, destLocationId: null }] }
        : {}),
    })
  const transfers = [
    row('f1', 'TR-2026-0001', 'REQUESTED'),
    row('f2', 'TR-2026-0002', 'APPROVED'),
    row('f3', 'TR-2026-0003', 'SHIPPED'),
    row('f4', 'TR-2026-0004', 'COMPLETED'),
    row('f5', 'TR-2026-0005', 'CANCELLED'),
  ]

  async function openList(page: Page, activeSiteId: string, url = '/stock-transfers') {
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), activeSiteId)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfers) }),
    )
    await ensureDefaultScopeContextHandshake(page)
    await page.goto(url)
    await page.waitForLoadState('networkidle')
    return errors
  }

  for (const viewport of [
    { name: '1280', width: 1280, height: 800 },
    { name: '375', width: 375, height: 812 },
  ]) {
    test(`Wien: open by default, Abgeschlossen reachable, Zu erledigen shows release/ship steps at ${viewport.name}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = await openList(page, MAIN_SITE_ID)
      const main = page.locator('main')
      await expect(main.getByText('TR-2026-0003').first()).toBeVisible()
      await expect(main.getByText('TR-2026-0004')).toHaveCount(0)
      await expect(main.getByText('TR-2026-0005')).toHaveCount(0)
      await testInfo.attach(`stock-transfers-open-default-wien-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await main.getByTestId('stock-transfer-quick-filter-COMPLETED').click()
      await expect(main.getByText('TR-2026-0004').first()).toBeVisible()
      await expect(page).toHaveURL(/filter_status=REQUESTED(,|%2C)APPROVED(,|%2C)SHIPPED(,|%2C)COMPLETED/)
      await page.reload()
      await expect(main.getByText('TR-2026-0004').first()).toBeVisible()
      await testInfo.attach(`stock-transfers-completed-reload-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await main.getByRole('button', { name: deCommonDataTable.reset }).click()
      const todo = main.getByTestId('stock-transfer-quick-filter-todo')
      await expect(todo).toHaveText(deInventory.stockTransfers.list.quickFilters.todo.replace('{{count}}', '2'))
      await todo.click()
      await expect(main.getByText('TR-2026-0001').first()).toBeVisible()
      await expect(main.getByText('TR-2026-0002').first()).toBeVisible()
      await expect(main.getByText('TR-2026-0003')).toHaveCount(0)
      await expect(page).toHaveURL(/filter_todo=1/)
      await testInfo.attach(`stock-transfers-todo-wien-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('Graz: Zu erledigen shows the shipped transfer to receive', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = await openList(page, GRZ_SITE_ID, '/stock-transfers?filter_todo=1')
    const main = page.locator('main')
    await expect(main.getByText('TR-2026-0003').first()).toBeVisible()
    await expect(main.getByText('TR-2026-0001')).toHaveCount(0)
    await expect(main.getByTestId('stock-transfer-quick-filter-todo')).toHaveText(deInventory.stockTransfers.list.quickFilters.todo.replace('{{count}}', '1'))
    await testInfo.attach('stock-transfers-todo-graz-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('An empty status result keeps the filters visible', async ({ page }, testInfo) => {
    const errors = await openList(page, MAIN_SITE_ID, '/stock-transfers?filter_status=REJECTED')
    const main = page.locator('main')
    await expect(main.getByText(deCommonDataTable.noResults)).toBeVisible()
    await expect(main.getByTestId('stock-transfer-quick-filter-REJECTED')).toHaveAttribute('aria-pressed', 'true')
    await testInfo.attach('stock-transfers-status-filter-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})

/** AUT-1676: partial receipt and close-with-difference are visible in list and detail. */
test.describe('Stock Transfer partial receipt (AUT-1676)', () => {
  const line = (shipped: string, received: string, returned: string) => ({
    id: 'line-1',
    catalogItemId: CATALOG_ITEM_ID,
    requestedQty: '3.000',
    approvedQty: '3.000',
    shippedQty: shipped,
    receivedQty: received,
    returnedQty: returned,
    sourceLocationId: null,
    destLocationId: null,
  })
  const transferWith = (id: string, number: string, status: string, qty: [string, string, string]) =>
    createMockStockTransfer({
      id,
      transferNumber: number,
      fromSiteId: MAIN_SITE_ID,
      toSiteId: GRZ_SITE_ID,
      status,
      version: 4,
      requestedByUserId: 'e2e-test-user',
      lines: [line(...qty)],
    })

  const expectClean = (page: Page) => {
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('response', (res) => {
      if ((res.url().includes('/api/stock-transfers') || res.url().includes('/api/me/sites')) && res.status() >= 400) problems.push(`${res.status()} ${res.url()}`)
    })
    return () => expect(problems).toEqual([])
  }

  for (const size of [
    { width: 1280, height: 900 },
    { width: 375, height: 800 },
  ]) {
    test(`WHEN 2 of 3 are received THEN the detail shows "Teilweise empfangen" and open 1 (${size.width}px)`, async ({ page }, testInfo) => {
      const assertClean = expectClean(page)
      await page.setViewportSize(size)
      await routeTransferDetail(page, transferWith(BIN_DETAIL_ID, 'TR-2026-0001', 'SHIPPED', ['3.000', '2.000', '0.000']), {
        activeSiteId: GRZ_SITE_ID,
      })

      const main = page.locator('main')
      await expect(main.getByText(deInventory.stockTransfers.progress.partial).first()).toBeVisible()
      if (size.width >= 1280) {
        await expect(main.getByRole('columnheader', { name: deInventory.stockTransfers.detail.columns.outstanding })).toBeVisible()
        await expect(main.getByTestId('outstanding-qty')).toHaveText('1')
      } else {
        await expect(main.getByText('offen 1')).toBeVisible()
      }
      assertClean()
      await testInfo.attach(`stock-transfer-detail-partial-de-${size.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  const closedCases = [
    {
      name: 'the rest is returned THEN the detail shows "Abgeschlossen mit Differenz" and open 0',
      qty: ['3.000', '2.500', '0.500'] as [string, string, string],
      differenceCount: 1,
      slug: 'difference',
    },
    {
      name: 'everything is received THEN the status stays plain "Abgeschlossen" without difference',
      qty: ['3.000', '3.000', '0.000'] as [string, string, string],
      differenceCount: 0,
      slug: 'full-receipt',
    },
  ]
  for (const { name, qty, differenceCount, slug } of closedCases) {
    test(`WHEN ${name} (1280px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await routeTransferDetail(page, transferWith(BIN_DETAIL_ID, 'TR-2026-0001', 'COMPLETED', qty), {
        activeSiteId: GRZ_SITE_ID,
      })

      const main = page.locator('main')
      await expect(main.getByText(DE_STATUS.COMPLETED).or(main.getByText(deInventory.stockTransfers.progress.difference)).first()).toBeVisible()
      await expect(main.getByText(deInventory.stockTransfers.progress.difference)).toHaveCount(differenceCount)
      await expect(main.getByTestId('outstanding-qty')).toHaveText('0')
      await testInfo.attach(`stock-transfer-detail-${slug}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN the list has partial, difference and full transfers THEN badges differ and the filter narrows to the difference (1280px)', async ({
    page,
  }, testInfo) => {
    const assertClean = expectClean(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    const transfers = [
      transferWith('l-partial', 'TR-L-PARTIAL', 'SHIPPED', ['3.000', '2.000', '0.000']),
      transferWith('l-diff', 'TR-L-DIFF', 'COMPLETED', ['3.000', '2.500', '0.500']),
      transferWith('l-full', 'TR-L-FULL', 'COMPLETED', ['3.000', '3.000', '0.000']),
    ]
    await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), GRZ_SITE_ID)
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transfers) })
    })

    await new AutoCorePage(page, '').navigate('/stock-transfers?filter_status=ALL')
    const main = page.locator('main')
    await expect(main.getByText(deInventory.stockTransfers.progress.partial)).toBeVisible()
    await expect(main.getByText(deInventory.stockTransfers.progress.difference)).toBeVisible()
    await expect(main.getByRole('row', { name: /TR-L-FULL/ }).getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    await testInfo.attach('stock-transfer-list-progress-badges-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await new AutoCorePage(page, '').navigate('/stock-transfers?cols=receiptProgress&filter_status=ALL')
    // badge plus the now visible "Empfang" column
    await expect(main.getByRole('row', { name: /TR-L-DIFF/ }).getByText(deInventory.stockTransfers.progress.difference)).toHaveCount(2)
    await expect(main.getByRole('row', { name: /TR-L-FULL/ })).not.toContainText(deInventory.stockTransfers.progress.difference)

    await new AutoCorePage(page, '').navigate('/stock-transfers?filter_receiptProgress=DIFFERENCE')
    await expect(main.getByTestId('stock-transfer-quick-filter-all')).toHaveAttribute('aria-pressed', 'true')
    await expect(main.getByTestId('stock-transfer-quick-filter-open')).toHaveAttribute('aria-pressed', 'false')
    await expect(main.getByText('TR-L-DIFF')).toBeVisible()
    await expect(main.getByText('TR-L-PARTIAL')).toHaveCount(0)
    await expect(main.getByText('TR-L-FULL')).toHaveCount(0)
    assertClean()
    await testInfo.attach('stock-transfer-list-filter-difference-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

/** AUT-1677: returning unreceived stock asks first (summary + mandatory reason) and stores the reason. */
test.describe('Stock Transfer return confirmation (AUT-1677)', () => {
  async function setupReturn(page: Page) {
    let currentTransfer = binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '1.000' })
    const returnBodies: Array<Record<string, unknown>> = []
    const problems = watchForErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/history`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })

    await page.addInitScript(
      (siteId) => window.localStorage.setItem('e2e-active-site-id', siteId),
      GRZ_SITE_ID,
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAIN_GRZ_SITES) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' })]),
        ),
      })
    })
    await routeItemDefaultBins(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(QA_BINS) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(withPartLabels(currentTransfer, DEFAULT_PART_ITEMS)),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/return`),
      async (route) => {
        const body = route.request().postDataJSON() as Record<string, unknown>
        returnBodies.push(body)
        currentTransfer = {
          ...binTransfer('COMPLETED', { approved: '4.000', shipped: '4.000', received: '1.000' }),
          returnReason: body.reason as 'NOT_ARRIVED',
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(currentTransfer) })
      },
    )

    const corePage = new AutoCorePage(page, '')
    await corePage.navigate(`/stock-transfers/${BIN_DETAIL_ID}`)
    await expect(page.getByRole('heading', { name: 'TR-2026-0001', exact: false }).first()).toBeVisible()
    return { returnBodies, problems }
  }

  for (const width of [1280, 375]) {
    test(`WHEN unreceived stock is returned THEN the dialog asks for a reason first and the reason is shown afterwards (${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const { returnBodies, problems } = await setupReturn(page)

      await page.getByPlaceholder(detailCopy.returnQtyPlaceholder).fill('3')
      await page.getByRole('button', { name: DE_INVENTORY.actions.returnUnreceived }).click()

      // Without a reason nothing is booked: the confirm button stays disabled.
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByTestId('return-summary')).toContainText('3')
      const confirm = dialog.getByRole('button', { name: detailCopy.returnDialog.confirm })
      await expect(confirm).toBeDisabled()
      await testInfo.attach(`stock-transfer-return-dialog-no-reason-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(returnBodies).toHaveLength(0)

      await dialog.getByLabel(detailCopy.returnReasons.TRANSPORT_DAMAGE).check()
      await expect(confirm).toBeEnabled()
      await testInfo.attach(`stock-transfer-return-dialog-reason-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await confirm.click()

      await expect(page.getByText(detailCopy.returnReasonLabel)).toBeVisible()
      await expect(page.getByText(detailCopy.returnReasons.TRANSPORT_DAMAGE, { exact: true })).toBeVisible()
      expect(returnBodies).toHaveLength(1)
      expect(returnBodies[0]).toMatchObject({ reason: 'TRANSPORT_DAMAGE' })
      await testInfo.attach(`stock-transfer-returned-reason-shown-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      // No console, page or network errors in the whole flow.
      expect(problems).toEqual([])
    })
  }
})

/** AUT-1674: a 422 from ship/receive names part number and bin code, and marks the position. */
test.describe('Stock Transfer action errors name the position (AUT-1674)', () => {
  const failures = [
    {
      name: 'ship-insufficient-stock',
      status: 'APPROVED' as const,
      quantities: { approved: '100.000', shipped: '0.000', received: '0.000' },
      activeSiteId: MAIN_SITE_ID,
      endpoint: 'ship',
      button: DE_INVENTORY.actions.ship,
      body: {
        code: 'STOCK_TRANSFER_INSUFFICIENT_STOCK',
        lineId: 'line-1',
        sku: 'OF-1007-MAH',
        locationCode: 'WH-VIE-01-A01',
        available: '5',
        requested: '100',
      },
      expected: 'OF-1007-MAH: auf WH-VIE-01-A01 nur 5 Stk. verfügbar (100 benötigt).',
    },
    {
      name: 'receive-frozen-bin',
      status: 'SHIPPED' as const,
      quantities: { approved: '4.000', shipped: '4.000', received: '1.000' },
      activeSiteId: GRZ_SITE_ID,
      endpoint: 'receive',
      button: DE_INVENTORY.actions.receiveStock,
      body: {
        code: 'STOCK_TRANSFER_DEST_BIN_FROZEN',
        lineId: 'line-1',
        sku: 'OF-1007-MAH',
        locationCode: 'WH-GRZ-01-B07',
      },
      expected: 'OF-1007-MAH: Der Rest muss auf WH-GRZ-01-B07 gebucht werden.',
    },
  ]

  for (const failure of failures) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 375, height: 812 },
    ]) {
      test(`WHEN ${failure.endpoint} fails with ${failure.body.code} THEN the toast and the position name part and bin, no UUID (${size.width}px)`, { tag: ['@golden-stock'] }, async ({
        page,
      }, testInfo) => {
        const consoleErrors: string[] = []
        const failedResponses: string[] = []
        page.on('console', (msg) => {
          if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) consoleErrors.push(msg.text())
        })
        page.on('pageerror', (error) => consoleErrors.push(error.message))
        page.on('response', (res) => {
          const mockedAction = res.url().endsWith(`/api/stock-transfers/${BIN_DETAIL_ID}/${failure.endpoint}`)
          if (res.url().includes('/api/stock-transfers') && !mockedAction && res.status() >= 400) {
            failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
          }
        })
        await page.setViewportSize(size)
        await routeTransferDetail(page, binTransfer(failure.status, failure.quantities), {
          locations: QA_BINS,
          activeSiteId: failure.activeSiteId,
          items: [{ id: CATALOG_ITEM_ID, sku: 'OF-1007-MAH', name: 'Oil Filter' }],
        })
        await page.route(
          AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/${failure.endpoint}`),
          async (route) => {
            await route.fulfill({
              status: 422,
              contentType: 'application/json',
              body: JSON.stringify({ statusCode: 422, message: 'x', ...failure.body }),
            })
          },
        )

        const row = page.locator('[data-table-row="true"]')
        if (failure.endpoint === 'receive') {
          await row.getByPlaceholder(detailCopy.receiveQtyPlaceholder).fill('3')
        }
        await page.getByRole('button', { name: failure.button, exact: true }).click()

        await expect(row.getByRole('alert')).toHaveText(failure.expected)
        await expect(page.getByText(failure.expected)).toHaveCount(1)
        await expect(page.locator('[data-sonner-toast]').getByText(DE_INVENTORY.stockTransfers.detail.toast.actionFailed)).toBeVisible()
        await expect(page.locator('body')).not.toContainText(SOURCE_BIN_UUID)
        expect(consoleErrors).toEqual([])
        expect(failedResponses).toEqual([])
        await row.getByRole('alert').scrollIntoViewIfNeeded()
        await expect(row.getByRole('alert')).toBeInViewport({ ratio: 1 })
        await testInfo.attach(`stock-transfer-${failure.name}-de-${size.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  }
})

test.describe('Stock Transfers — packing slip and delivery note (AUT-1684)', () => {
  const copy = DE_INVENTORY.actions
  const PDF_BYTES = Buffer.from('%PDF-1.4\n%%EOF\n')

  async function routeDocument(page: Page, kind: 'packing-slip' | 'delivery-note', status = 200) {
    const calls: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/document/${kind}`), (route) => {
      calls.push(route.request().url())
      if (status !== 200) {
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: 'PDF down' }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF_BYTES })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}/stock-by-location`), (route) =>
      route.fulfill({ json: [] }),
    )
    return calls
  }

  for (const width of [375, 1280]) {
    test(`WHEN an approved transfer opens at ${width}px THEN Packzettel drucken downloads the PDF`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      const calls = await routeDocument(page, 'packing-slip')
      await routeTransferDetail(page, binTransfer('APPROVED', { approved: '4.000', shipped: '0.000', received: '0.000' }), {
        locations: QA_BINS,
        activeSiteId: MAIN_SITE_ID,
      })

      const button = page.getByRole('button', { name: copy.printPackingSlip })
      await expect(button).toBeVisible()
      await expect(page.getByRole('button', { name: copy.printDeliveryNote })).toHaveCount(0)
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(width < 1024 ? 44 : 32)
      await testInfo.attach(`stock-transfer-packing-slip-offered-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
      expect(download.suggestedFilename()).toBe('packing-slip-TR-2026-0001.pdf')
      expect(calls).toHaveLength(1)
      await expect(button).toBeEnabled()
      expect(errors).toEqual([])
    })
  }

  test('WHEN a shipped transfer opens at 375px THEN Lieferschein drucken downloads the PDF', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const calls = await routeDocument(page, 'delivery-note')
    await routeTransferDetail(page, binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '0.000' }), {
      locations: QA_BINS,
      activeSiteId: MAIN_SITE_ID,
    })

    const button = page.getByRole('button', { name: copy.printDeliveryNote })
    await expect(button).toBeVisible()
    await testInfo.attach('stock-transfer-delivery-note-offered-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    expect(download.suggestedFilename()).toBe('delivery-note-TR-2026-0001.pdf')
    expect(calls).toHaveLength(1)
  })

  test('WHEN the PDF cannot be created THEN an error toast shows and the button stays usable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await routeDocument(page, 'packing-slip', 500)
    await routeTransferDetail(page, binTransfer('APPROVED', { approved: '4.000', shipped: '0.000', received: '0.000' }), {
      locations: QA_BINS,
      activeSiteId: MAIN_SITE_ID,
    })

    await page.getByRole('button', { name: copy.printPackingSlip }).click()
    // The 500 maps to the generic server-error copy of the error catalogue.
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    await expect(page.getByRole('button', { name: copy.printPackingSlip })).toBeEnabled()
    await testInfo.attach('stock-transfer-packing-slip-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the transfer is only requested THEN no document action is offered', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await routeTransferDetail(
      page,
      { ...binTransfer('APPROVED', { approved: '4.000', shipped: '0.000', received: '0.000' }), status: 'REQUESTED' },
      { locations: QA_BINS, activeSiteId: MAIN_SITE_ID },
    )

    await expect(page.getByRole('button', { name: copy.printPackingSlip })).toHaveCount(0)
    await expect(page.getByRole('button', { name: copy.printDeliveryNote })).toHaveCount(0)
    await testInfo.attach('stock-transfer-requested-no-document-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Stock transfer reject needs a reason (AUT-1683)', () => {
  const rejectCopy = detailCopy.rejectDialog

  for (const { width, height } of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`WHEN a request is rejected without and then with a reason THEN confirm stays off until a reason exists and the trimmed reason is sent (${width}px)`, async ({
      page,
    }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      })
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}/stock-by-location`),
        async (route) => {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
        },
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${CATALOG_ITEM_ID}`), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockInventoryItem({ id: CATALOG_ITEM_ID, sku: 'FILTER-01', name: 'Oil Filter' })),
        })
      })
      await page.setViewportSize({ width, height })
      await routeTransferDetail(page, shortStockRequest(), { activeSiteId: MAIN_SITE_ID })

      // The header offers Stornieren (not Abbrechen) next to Ablehnen.
      await expect(
        page.getByRole('button', { name: DE_INVENTORY.actions.cancelTransferTrigger, exact: true }),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Abbrechen', exact: true })).toHaveCount(0)

      let rejectBody: Record<string, unknown> | null = null
      await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/reject`), async (route) => {
        rejectBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(shortStockRequest()) })
      })

      await page.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText(rejectCopy.title)
      const confirm = dialog.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true })
      await expect(confirm).toBeDisabled()
      if (width < 768) expect(await controlsShorterThan44(dialog)).toEqual([])
      await testInfo.attach(`transfer-reject-no-reason-disabled-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(rejectBody).toBeNull()

      await dialog.getByRole('radio', { name: rejectCopy.quickReasons.wrongPart }).click()
      await expect(dialog.getByLabel(rejectCopy.reason)).toHaveValue(rejectCopy.quickReasons.wrongPart)
      await dialog.getByLabel(rejectCopy.reason).fill(`  ${rejectCopy.quickReasons.wrongPart}, Nr. prüfen `)
      await expect(confirm).toBeEnabled()
      await testInfo.attach(`transfer-reject-with-reason-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await confirm.click()

      await expect.poll(() => rejectBody).toEqual({
        expectedVersion: 1,
        reason: `${rejectCopy.quickReasons.wrongPart}, Nr. prüfen`,
      })
      expect(flowErrors).toEqual([])
    })
  }

  test('WHEN the server answers STOCK_TRANSFER_REJECT_REASON_REQUIRED THEN the German error text is shown (1280px)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await routeTransferDetail(page, shortStockRequest(), { activeSiteId: MAIN_SITE_ID })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/reject`), async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 422, message: 'x', code: 'STOCK_TRANSFER_REJECT_REASON_REQUIRED' }),
      })
    })

    await page.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByLabel(rejectCopy.reason).fill('Nicht vorrätig')
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true }).click()

    const toast = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: deErrors.codes.STOCK_TRANSFER_REJECT_REASON_REQUIRED })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await testInfo.attach('transfer-reject-reason-required-error-de-1280', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  for (const { width, height } of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`WHEN the requesting site opens a rejected transfer THEN the reject reason is shown (${width}px)`, async ({
      page,
    }, testInfo) => {
      const reason = 'Falsches Teil, Nr. prüfen'
      await page.setViewportSize({ width, height })
      await routeTransferDetail(page, { ...shortStockRequest(), status: 'REJECTED', rejectReason: reason }, { activeSiteId: GRZ_SITE_ID })

      const label = page.getByText(detailCopy.rejectReason, { exact: true })
      await expect(label).toBeVisible()
      await expect(page.getByText(reason, { exact: true })).toBeVisible()
      await label.scrollIntoViewIfNeeded()
      await testInfo.attach(`transfer-rejected-reason-shown-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  }
})

/** AUT-3543: a return travels back to the source site, which accepts it into a bin or blocks it. */
test.describe('Stock Transfer return acceptance (AUT-3543)', () => {
  const OTHER_BIN = { id: '5814c62c-3333-4000-8000-000000000003', code: 'QA-BIN-MAIN-02', name: 'Spare Bin', type: 'bin', siteId: MAIN_SITE_ID }
  const MAIN_SOURCE_BIN = QA_BINS[0]

  function returningTransfer(
    returnReason: 'NOT_ARRIVED' | 'TRANSPORT_DAMAGE' | 'WRONG_DELIVERY',
    line: Partial<{ returningQty: string; returnedQty: string; blockedQty: string; wrongItemNote: string }> = {},
  ) {
    const transfer = binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '2.000' })
    return {
      ...transfer,
      returnReason,
      lines: transfer.lines.map((entry) => ({ ...entry, returningQty: '2.000', ...line })),
    }
  }

  async function routeAccept(page: Page, response: { status: number; body: unknown }) {
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/accept-return`), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ status: response.status, contentType: 'application/json', body: JSON.stringify(response.body) })
    })
    return bodies
  }

  const acceptButton = (page: Page) => page.getByRole('button', { name: DE_INVENTORY.actions.acceptReturn, exact: true })

  for (const width of [375, 1280]) {
    test(`WHEN the source site accepts a return into its bin THEN the chosen bin is sent (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      const accepted = returningTransfer('NOT_ARRIVED', { returningQty: '0.000', returnedQty: '2.000' })
      const bodies = await routeAccept(page, { status: 200, body: accepted })
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
      await routeTransferDetail(page, returningTransfer('NOT_ARRIVED'), { locations: [MAIN_SOURCE_BIN, OTHER_BIN], activeSiteId: MAIN_SITE_ID })

      await expect(page.getByText(detailCopy.returningNote.replace('{{qty}}', '2')).first()).toBeVisible()
      await expectNoPageScroll(page)
      await acceptButton(page).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('combobox')).toContainText(SOURCE_BIN.code)
      await testInfo.attach(`stock-transfer-accept-return-restock-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      const confirm = dialog.getByRole('button', { name: detailCopy.acceptDialog.confirm })
      expect((await confirm.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await confirm.click()

      await expect.poll(() => bodies.length).toBe(1)
      expect(bodies[0]).toMatchObject({ lines: [{ id: 'line-1', acceptQty: 2, disposition: 'RESTOCK', locationId: SOURCE_BIN_UUID }] })
      await expect(page.getByText(detailCopy.toast.returnAccepted)).toBeVisible()
      expect(errors).toEqual([])
    })
  }

  test('WHEN the old bin is deactivated THEN another bin must be chosen before confirming (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies = await routeAccept(page, { status: 200, body: returningTransfer('NOT_ARRIVED') })
    await routeTransferDetail(page, returningTransfer('NOT_ARRIVED'), { locations: [OTHER_BIN], activeSiteId: MAIN_SITE_ID })

    await acceptButton(page).click()
    const dialog = page.getByRole('alertdialog')
    const confirm = dialog.getByRole('button', { name: detailCopy.acceptDialog.confirm })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(detailCopy.acceptDialog.missing.bin)
    await testInfo.attach('stock-transfer-accept-return-no-bin-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: OTHER_BIN.code }).click()
    await confirm.click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ lines: [{ locationId: OTHER_BIN.id }] })
  })

  test('WHEN damaged goods are accepted THEN they can only be blocked and the line shows it (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const blocked = returningTransfer('TRANSPORT_DAMAGE', { returningQty: '0.000', returnedQty: '2.000', blockedQty: '2.000' })
    const bodies = await routeAccept(page, { status: 200, body: blocked })
    await routeTransferDetail(page, returningTransfer('TRANSPORT_DAMAGE'), { locations: [MAIN_SOURCE_BIN], activeSiteId: MAIN_SITE_ID })
    // The refetch after the mutation returns the blocked state.
    await acceptButton(page).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('radio')).toHaveCount(0)
    await expect(dialog.getByText(detailCopy.disposition.BLOCKED)).toBeVisible()
    await testInfo.attach('stock-transfer-accept-return-damaged-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}`), (route) => route.fulfill({ json: blocked }))
    await dialog.getByRole('button', { name: detailCopy.acceptDialog.confirm }).click()

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ lines: [{ disposition: 'BLOCKED' }] })
    const note = page.getByText(detailCopy.blockedNote.replace('{{qty}}', '2')).first()
    await expect(dialog).toBeHidden()
    // The line list re-renders after the refetch, so the node can be replaced while scrolling.
    await expect(async () => {
      await note.evaluate((element) => element.scrollIntoView({ block: 'center' }), undefined, { timeout: 1000 })
      await expect(note).toBeInViewport({ timeout: 1000 })
    }).toPass()
    await testInfo.attach('stock-transfer-blocked-note-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN only one of two parts has arrived THEN the other can be left out (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const oneLine = returningTransfer('NOT_ARRIVED')
    const twoLines = { ...oneLine, lines: [oneLine.lines[0]!, { ...oneLine.lines[0]!, id: 'line-2', catalogItemId: 'catalog-2' }] }
    const bodies = await routeAccept(page, { status: 200, body: twoLines })
    await routeTransferDetail(page, twoLines, { locations: [MAIN_SOURCE_BIN], activeSiteId: MAIN_SITE_ID })

    await acceptButton(page).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('checkbox', { name: detailCopy.acceptDialog.arrived.replace('{{part}}', 'BRAKE-02') }).uncheck()
    await expect(dialog.getByTestId('accept-return-line').nth(1).getByRole('textbox')).toHaveCount(0)
    await testInfo.attach('stock-transfer-accept-return-partial-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: detailCopy.acceptDialog.confirm }).click()

    await expect.poll(() => bodies.length).toBe(1)
    expect((bodies[0] as { lines: { id: string }[] }).lines.map((sent) => sent.id)).toEqual(['line-1'])
  })

  test('WHEN accepting fails THEN the German error names the part (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await routeAccept(page, {
      status: 422,
      body: { code: 'STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING', message: 'x', lineId: 'line-1', sku: 'FILTER-01', outstanding: '1' },
    })
    await routeTransferDetail(page, returningTransfer('NOT_ARRIVED'), { locations: [MAIN_SOURCE_BIN], activeSiteId: MAIN_SITE_ID })

    await acceptButton(page).click()
    await page.getByRole('alertdialog').getByRole('button', { name: detailCopy.acceptDialog.confirm }).click()
    const error = page.getByRole('alert').filter({ hasText: 'FILTER-01' }).first()
    await error.scrollIntoViewIfNeeded()
    await expect(error).toContainText(deErrors.codes.STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING.replace('{{sku}}', 'FILTER-01').replace('{{outstanding}}', '1'))
    await testInfo.attach('stock-transfer-accept-return-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a return is on its way and the destination site is active THEN the source site is asked to switch (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await routeTransferDetail(page, returningTransfer('WRONG_DELIVERY', { wrongItemNote: 'OX-204' }), { activeSiteId: GRZ_SITE_ID })

    await expect(acceptButton(page)).toHaveCount(0)
    // Everything is received or on the way back: nothing is left for the destination to do.
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true })).toHaveCount(0)
    await expect(page.getByText(detailCopy.switchToSourceSiteForReturn.replace('{{site}}', 'Vienna Workshop'))).toBeVisible()
    const note = page.getByText(detailCopy.wrongItemFound.replace('{{item}}', 'OX-204')).first()
    await note.scrollIntoViewIfNeeded()
    await expect(note).toBeVisible()
    await testInfo.attach('stock-transfer-return-in-transit-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN wrong delivery is returned THEN the delivered part can be recorded (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${BIN_DETAIL_ID}/return`), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ json: returningTransfer('WRONG_DELIVERY', { wrongItemNote: 'OX-204' }) })
    })
    await routeTransferDetail(page, binTransfer('SHIPPED', { approved: '4.000', shipped: '4.000', received: '2.000' }), {
      locations: QA_BINS,
      activeSiteId: GRZ_SITE_ID,
    })

    await page.locator('[data-table-row="true"]').getByPlaceholder(detailCopy.returnQtyPlaceholder).fill('2')
    await page.getByRole('button', { name: DE_INVENTORY.actions.returnUnreceived }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('radio', { name: detailCopy.returnReasons.WRONG_DELIVERY }).check()
    await dialog.getByLabel(detailCopy.returnDialog.wrongItem.replace('{{part}}', 'FILTER-01')).fill('OX-204')
    await testInfo.attach('stock-transfer-return-wrong-item-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: detailCopy.returnDialog.confirm }).click()

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ reason: 'WRONG_DELIVERY', lines: [{ returnQty: 2, wrongItemNote: 'OX-204' }] })
  })
})

test.describe('Stock Transfers — edit a request (AUT-3553)', () => {
  test('WHEN the requester edits a requested transfer on a phone THEN the dialog fits and the new quantity is saved', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 })
    const transfer = createMockStockTransfer({
      id: TRANSFER_ID,
      transferNumber: 'TR-2026-0042',
      fromSiteId: FROM_SITE_ID,
      fromSiteName: 'Wien',
      toSiteId: TO_SITE_ID,
      toSiteName: 'Graz',
      status: 'REQUESTED',
      version: 1,
      requestedByMe: true,
      lines: [
        {
          id: 'line-1',
          catalogItemId: CATALOG_ITEM_ID,
          sku: 'FILTER-01',
          name: 'Ölfilter',
          unit: 'pcs',
          requestedQty: '5.000',
          approvedQty: '0.000',
          shippedQty: '0.000',
          receivedQty: '0.000',
          returnedQty: '0.000',
          sourceLocationId: null,
          destLocationId: null,
        },
      ],
    })
    let current = transfer
    let saved: unknown
    const json = (path: string, body: unknown) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
    await ensureDefaultScopeContextHandshake(page)
    await json('/api/saved-views', [])
    await json('/api/stock-transfers/open-steps', { count: 0 })
    await json('/api/me/sites', [{ id: TO_SITE_ID, code: 'GRZ', name: 'Graz', legalEntityId: 'entity-1', legalEntityName: 'AT GmbH' }])
    await json('/api/sites', [])
    await json('/api/inventory/locations', [])
    await json('/api/inventory/stock-at-site', [])
    await json('/api/workshop/orders', { data: [], meta: { total: 0 } })
    await json('/api/bays', { data: [], meta: { total: 0 } })
    await json(`/api/stock-transfers/${TRANSFER_ID}/history`, [])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`), (route) => {
      if (route.request().method() === 'PATCH') {
        saved = route.request().postDataJSON()
        current = { ...current, version: 2, lines: [{ ...current.lines[0], requestedQty: '3' }] }
      }
      return route.fulfill({ json: current })
    })
    const errors = trackErrors(page)

    await page.goto(`/stock-transfers/${TRANSFER_ID}`)
    await page.getByRole('button', { name: deInventory.actions.editTransfer }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.stockTransfers.edit.title })
    const quantity = dialog.getByRole('textbox', { name: /FILTER-01/ })
    await expect(quantity).toHaveValue('5')
    await quantity.fill('3')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('transfer-edit-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: deInventory.stockTransfers.edit.save }).click()
    await expect(dialog).toBeHidden()
    expect(saved).toMatchObject({ expectedVersion: 1, lines: [{ catalogItemId: CATALOG_ITEM_ID, requestedQty: 3 }] })
    expect(errors).toEqual([])
  })
})
