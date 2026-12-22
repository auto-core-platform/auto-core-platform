import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { watchForErrors } from './utils/hr-employee-mocks'
import { createMockInventoryItem, createMockStockTransfer } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-3542: "Nicht angekommen" opens a clarification instead of booking the goods back as available. */
const detail = deInventory.stockTransfers.detail
const clarification = detail.clarification
const actions = deInventory.actions

const WIEN = 'site-wien'
const GRAZ = 'site-graz'
const TRANSFER_ID = 'transfer-clarification-1'

type Transfer = ReturnType<typeof createMockStockTransfer>
type Quantities = { returnedQty?: string; missingQty?: string; lostQty?: string }

function shippedTransfer(quantities: Quantities = {}, overrides: Partial<Transfer> = {}): Transfer {
  return createMockStockTransfer({
    id: TRANSFER_ID,
    transferNumber: 'TR-2026-0077',
    fromSiteId: WIEN,
    fromSiteName: 'Wien',
    toSiteId: GRAZ,
    toSiteName: 'Graz',
    status: 'SHIPPED',
    version: 3,
    lines: [
      {
        id: 'line-1',
        catalogItemId: 'catalog-1',
        sku: 'WB-1022-MAN',
        name: 'Wischerblatt',
        requestedQty: '2.000',
        approvedQty: '2.000',
        shippedQty: '2.000',
        receivedQty: '0.000',
        returnedQty: '0.000',
        missingQty: '0.000',
        lostQty: '0.000',
        sourceLocationId: 'bin-1',
        destLocationId: null,
        ...quantities,
      },
    ],
    ...overrides,
  })
}

const reported = () => shippedTransfer({ missingQty: '2.000' }, { version: 4, returnReason: 'NOT_ARRIVED' })

async function openApp(page: Page, activeSiteId: string, initial: Transfer) {
  const state = { transfer: initial, history: [] as unknown[] }
  const bodies: Record<string, Array<Record<string, unknown>>> = { return: [], found: [], 'write-off': [] }
  const problems = watchForErrors(page)
  await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), activeSiteId)
  const site = (id: string, code: string, name: string) => ({ id, code, name, legalEntityId: 'entity-1', legalEntityName: 'AT GmbH' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [activeSiteId === WIEN ? site(WIEN, 'VIE', 'Wien') : site(GRAZ, 'GRZ', 'Graz')] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 1 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill({ json: [state.transfer] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/catalog-1'), (route) =>
    route.fulfill({ json: createMockInventoryItem({ id: 'catalog-1', sku: 'WB-1022-MAN', name: 'Wischerblatt' }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`), (route) =>
    route.fulfill({ json: state.transfer }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/history`), (route) =>
    route.fulfill({ json: state.history }),
  )
  const answer = (action: string, next: () => Transfer) =>
    page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/${action}`), (route) => {
      bodies[action].push(route.request().postDataJSON() as Record<string, unknown>)
      state.transfer = next()
      return route.fulfill({ json: state.transfer })
    })
  await answer('return', reported)
  await answer('found', () => shippedTransfer({ returnedQty: '2.000' }, { status: 'COMPLETED', version: 5 }))
  await answer('write-off', () => {
    state.history = [
      {
        id: 'lost-0',
        kind: 'LOST',
        occurredAt: '2026-09-18T08:00:00.000Z',
        actorName: 'Anna Huber',
        reason: 'Paket nicht auffindbar',
        lines: [{ sku: 'WB-1022-MAN', name: 'Wischerblatt', quantity: '2' }],
      },
    ]
    return shippedTransfer({ lostQty: '2.000' }, { status: 'COMPLETED', version: 5 })
  })
  return { bodies, problems }
}

async function openDetail(page: Page) {
  await new AutoCorePage(page, '').navigate(`/stock-transfers/${TRANSFER_ID}`)
  await expect(page.getByRole('heading', { name: 'TR-2026-0077', exact: false }).first()).toBeVisible()
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

for (const width of [1280, 375]) {
  test.describe(`Stock transfer not-arrived clarification (AUT-3542) at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    test('WHEN Graz reports the goods as not arrived THEN a clarification opens and nothing is booked back', async ({ page }, testInfo) => {
      const { bodies, problems } = await openApp(page, GRAZ, shippedTransfer())
      await openDetail(page)
      await expect(page.getByTestId('transfer-clarification')).toHaveCount(0)

      await page.getByPlaceholder(detail.returnQtyPlaceholder).fill('2')
      await page.getByRole('button', { name: actions.returnUnreceived }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByLabel(detail.returnReasons.NOT_ARRIVED).check()
      await expect(dialog.getByRole('button', { name: detail.returnDialog.confirmNotArrived })).toBeEnabled()
      await expectNoPageScroll(page)
      await shot(page, testInfo, `transfer-clarification-report-dialog-de-${width}`)
      await dialog.getByRole('button', { name: detail.returnDialog.confirmNotArrived }).click()

      const card = page.getByTestId('transfer-clarification')
      await expect(card).toContainText('2 × WB-1022-MAN unterwegs')
      await expect(card).toContainText(clarification.waiting.replace('{{site}}', 'Wien'))
      await expect(card.getByRole('button')).toHaveCount(1) // only the info hint, no resolution
      await expect(page.getByText(deInventory.stockTransfers.progress.clarification).first()).toBeVisible()
      expect(bodies.return[0]).toMatchObject({ reason: 'NOT_ARRIVED', lines: [{ id: 'line-1', returnQty: 2 }] })
      await shot(page, testInfo, `transfer-clarification-waiting-de-${width}`)
      expect(problems).toEqual([])
    })

    test('WHEN Wien opens "Zu erledigen" THEN the open clarification is listed', async ({ page }, testInfo) => {
      const { problems } = await openApp(page, WIEN, reported())
      await new AutoCorePage(page, '').navigate('/stock-transfers?filter_todo=1')

      await expect(page.getByText('TR-2026-0077').first()).toBeVisible()
      await expect(page.getByText(deInventory.stockTransfers.progress.clarification).first()).toBeVisible()
      await expectNoPageScroll(page)
      await shot(page, testInfo, `transfer-clarification-todo-list-de-${width}`)
      expect(problems).toEqual([])
    })

    test('WHEN Wien finds the goods THEN they go back to the shelf and the clarification closes', async ({ page }, testInfo) => {
      const { bodies, problems } = await openApp(page, WIEN, reported())
      await openDetail(page)
      const found = page.getByRole('button', { name: actions.foundMissing })
      expect((await found.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `transfer-clarification-open-sender-de-${width}`)

      await found.click()
      await page.getByRole('alertdialog').getByRole('button', { name: clarification.confirmFound }).click()

      await expect(page.getByText(detail.toast.found)).toBeVisible()
      await expect(page.getByTestId('transfer-clarification')).toHaveCount(0)
      expect(bodies.found[0]).toMatchObject({ expectedVersion: 4, lines: [{ id: 'line-1', qty: 2 }] })
      await shot(page, testInfo, `transfer-clarification-found-de-${width}`)
      expect(problems).toEqual([])
    })

    test('WHEN Wien writes the loss off THEN a reason is required and the history names it', async ({ page }, testInfo) => {
      const { bodies, problems } = await openApp(page, WIEN, reported())
      await openDetail(page)
      await page.getByRole('button', { name: actions.writeOffLoss }).click()
      const dialog = page.getByRole('alertdialog')
      const confirm = dialog.getByRole('button', { name: actions.writeOffLoss })
      await expect(confirm).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(clarification.blocker.noteMissing)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `transfer-clarification-writeoff-no-reason-de-${width}`)

      await dialog.getByLabel(clarification.note).fill('Paket nicht auffindbar')
      await confirm.click()

      await expect(page.getByTestId('transfer-history-LOST')).toContainText('Paket nicht auffindbar')
      await expect(page.getByTestId('transfer-clarification')).toHaveCount(0)
      expect(bodies['write-off'][0]).toMatchObject({ note: 'Paket nicht auffindbar', lines: [{ id: 'line-1', qty: 2 }] })
      await shot(page, testInfo, `transfer-clarification-written-off-de-${width}`)
      expect(problems).toEqual([])
    })

    test('WHEN the server refuses the write-off THEN the message names the part and the card stays', async ({ page }, testInfo) => {
      await openApp(page, WIEN, reported())
      await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/write-off`), (route) =>
        route.fulfill({
          status: 422,
          json: { code: 'STOCK_TRANSFER_LOSS_VALUE_MISSING', lineId: 'line-1', sku: 'WB-1022-MAN' },
        }),
      )
      await openDetail(page)
      await page.getByRole('button', { name: actions.writeOffLoss }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByLabel(clarification.note).fill('Verlust')
      await dialog.getByRole('button', { name: actions.writeOffLoss }).click()

      await expect(
        page.getByText(deErrors.codes.STOCK_TRANSFER_LOSS_VALUE_MISSING.replace('{{sku}}', 'WB-1022-MAN')),
      ).toBeVisible()
      await expect(page.getByTestId('transfer-clarification')).toBeVisible()
      await shot(page, testInfo, `transfer-clarification-writeoff-error-de-${width}`)
    })
  })
}
