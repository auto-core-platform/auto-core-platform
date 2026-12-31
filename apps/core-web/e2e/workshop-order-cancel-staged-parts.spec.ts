import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { openOrderNotices } from './utils/workshop-order-page'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-3124: Cancelling a workshop order with staged parts returns them to their origin bin
 * (or default bin / dialog selection) instead of failing with 422 on the staging tote.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-cancel-staged'
const ORDER_NUMBER = 'WO-2026-0070'

const STAGED_TASKS = [
  {
    id: 'TASK-1',
    title: 'Bremsen vorne',
    done: false,
    status: 'NOT_STARTED',
    lineItems: [
      {
        id: 'line-1',
        type: 'PART',
        itemNo: '0 986 494 123',
        description: 'Bremsbelagsatz',
        qty: 2,
        pickedQty: 2,
        unitPrice: 45,
        partExecutionStatus: 'STAGED',
      },
    ],
    mechanicNotes: '',
  },
]

const BINS = [
  { id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01', type: 'bin', is_active: true },
  { id: 'bin-b2', code: 'B-02', name: 'Regal B, Fach 02', type: 'bin', is_active: true },
]

/** AUT-4826: two spark plugs already issued; they go back to their default bin. */
const ISSUED_PART = {
  reservationId: 'res-2',
  lineItemId: 'line-2',
  itemNo: 'BKR6E',
  description: 'Zündkerze',
  quantity: 2,
  unit: 'pcs',
  originLocation: null,
  defaultLocation: BINS[1],
  resolvedLocation: BINS[1],
  resolutionSource: 'default',
  issueSource: 'LEDGER',
}

async function setupStagedOrder(
  page: Page,
  options: {
    preview: unknown
    cancelResponse?: { status: number; body: unknown }
  },
) {
  await mockWorkshopOrderDetail(page, {
    id: ORDER_ID,
    orderNumber: ORDER_NUMBER,
    status: 'INTAKE',
    tasks: STAGED_TASKS,
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel-preview`), (route) =>
    route.fulfill({ status: 200, json: options.preview }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ status: 200, json: BINS }),
  )

  const cancelBodies: unknown[] = []
  let current = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: ORDER_NUMBER,
    status: 'INTAKE',
    tasks: STAGED_TASKS,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: current }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), async (route) => {
    const raw = route.request().postData()
    cancelBodies.push(raw ? JSON.parse(raw) : null)
    if (options.cancelResponse) {
      return route.fulfill({ status: options.cancelResponse.status, json: options.cancelResponse.body })
    }
    current = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: ORDER_NUMBER,
      status: 'CANCELLED',
      tasks: STAGED_TASKS,
    })
    return route.fulfill({ status: 200, json: current })
  })

  return { cancelBodies }
}

async function openCancelDialog(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
  await page.getByTestId('order-status-trigger').click()
  await page.getByTestId('order-status-item-workOrder.cancel').click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: 'Doppelt angelegt' }).check()
  return dialog
}

test.describe('AUT-3124: cancel order with staged parts', () => {
  for (const viewport of [
    { name: '1280', width: 1280, height: 900, issuedParts: [], issuedBody: {} },
    {
      name: '375',
      width: 375,
      height: 812,
      issuedParts: [ISSUED_PART],
      issuedBody: { issuedReturns: [{ reservationId: 'res-2', quantity: 2, locationId: 'bin-b2' }] },
    },
  ]) {
    test(`WHEN cancelling an order with staged parts THEN origin bin is shown and order cancels (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { cancelBodies } = await setupStagedOrder(page, {
        preview: {
          stagedParts: [
            {
              reservationId: 'res-1',
              lineItemId: 'line-1',
              itemNo: '0 986 494 123',
              description: 'Bremsbelagsatz',
              quantity: 2,
              unit: 'pcs',
              originLocation: BINS[0],
              defaultLocation: null,
              resolvedLocation: BINS[0],
              resolutionSource: 'origin',
            },
          ],
          issuedParts: viewport.issuedParts,
        },
      })

      const dialog = await openCancelDialog(page, viewport.width, viewport.height)
      await expect(dialog).toContainText('2 Stk. 0 986 494 123 zurück nach Regal A, Fach 01')
      const issued = dialog.getByTestId('cancel-order-issued-parts')
      await expect(issued).toHaveCount(viewport.issuedParts.length)
      if (viewport.issuedParts.length > 0) {
        await issued.scrollIntoViewIfNeeded()
        await expect(issued).toContainText('Verbaut, verbraucht oder beschädigt?')
        await expect(issued).toContainText('2 Stk. BKR6E zurück nach Regal B, Fach 02')
      }
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      expect(fits, 'dialog overflows viewport').toBe(true)
      await testInfo.attach(`aut3124-cancel-staged-dialog-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('button', { name: 'Stornieren' }).click()
      await expect(page.locator('header').filter({ hasText: ORDER_NUMBER })).toContainText('Storniert')
      expect(cancelBodies).toEqual([
        { reason: 'DUPLICATE', returnLocations: [{ reservationId: 'res-1', locationId: 'bin-a1' }], ...viewport.issuedBody },
      ])
      if (viewport.name === '1280') {
        await testInfo.attach('aut3124-cancel-staged-done-de-1280', {
          body: await page.locator('header').filter({ hasText: ORDER_NUMBER }).screenshot(),
          contentType: 'image/png',
        })
      }
      expect(errors).toEqual([])
    })
  }

  test('WHEN advisor changes the return bin in the dialog THEN the chosen bin is submitted', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { cancelBodies } = await setupStagedOrder(page, {
      preview: {
        stagedParts: [
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: BINS[0],
            defaultLocation: null,
            resolvedLocation: BINS[0],
            resolutionSource: 'origin',
          },
        ],
      },
    })

    const dialog = await openCancelDialog(page, 1280, 900)
    await dialog.getByTestId('cancel-return-bin-res-1').click()
    await page.getByRole('option', { name: /Regal B, Fach 02/ }).click()
    await expect(dialog).toContainText('2 Stk. 0 986 494 123 zurück nach Regal B, Fach 02')
    await testInfo.attach('aut3124-cancel-staged-bin-changed-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Stornieren' }).click()
    await expect(page.locator('header').filter({ hasText: ORDER_NUMBER })).toContainText('Storniert')
    expect(cancelBodies).toEqual([{ reason: 'DUPLICATE', returnLocations: [{ reservationId: 'res-1', locationId: 'bin-b2' }] }])
    expect(errors).toEqual([])
  })

  test('WHEN origin bin is missing or inactive THEN default bin is preselected with hint', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupStagedOrder(page, {
      preview: {
        stagedParts: [
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: null,
            defaultLocation: BINS[1],
            resolvedLocation: BINS[1],
            resolutionSource: 'default',
          },
        ],
      },
    })

    const dialog = await openCancelDialog(page, 1280, 900)
    await expect(dialog).toContainText('2 Stk. 0 986 494 123 zurück nach Regal B, Fach 02')
    await expect(dialog).toContainText('Herkunftsplatz fehlt oder inaktiv – Standardplatz gewählt.')
    await testInfo.attach('aut3124-cancel-staged-default-bin-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN neither origin nor default bin exists THEN confirm is disabled with DisabledReason until selected', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupStagedOrder(page, {
      preview: {
        stagedParts: [
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: null,
            defaultLocation: null,
            resolvedLocation: null,
            resolutionSource: 'none',
          },
        ],
      },
    })

    const dialog = await openCancelDialog(page, 1280, 900)
    const confirm = dialog.getByRole('button', { name: 'Stornieren' })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Rückgabe für alle Teile wählen.')
    await testInfo.attach('aut3124-cancel-staged-missing-bin-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByTestId('cancel-return-bin-res-1').click()
    await page.getByRole('option', { name: /Regal A, Fach 01/ }).click()
    await expect(confirm).toBeEnabled()
    expect(errors).toEqual([])
  })

  test('WHEN server returns WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED THEN German error toast is shown', async ({ page }, testInfo) => {
    await setupStagedOrder(page, {
      preview: {
        stagedParts: [
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: BINS[0],
            defaultLocation: null,
            resolvedLocation: BINS[0],
            resolutionSource: 'origin',
          },
        ],
      },
      cancelResponse: {
        status: 422,
        body: {
          code: 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED',
          message: 'No active return bin found for staged parts. Please select a storage bin.',
        },
      },
    })

    const dialog = await openCancelDialog(page, 1280, 900)
    await dialog.getByRole('button', { name: 'Stornieren' }).click()
    const toast = page.getByText('Für bereitgelegte Teile fehlt ein aktiver Rückgabe-Lagerplatz. Bitte Lagerplatz auswählen.')
    await expect(toast).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await testInfo.attach('aut3124-cancel-staged-error-422-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-4028: cancel with a reason and take it back', () => {
  test('WHEN an order is cancelled and undone THEN header names date, person and reason, then the order is back', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { cancelBodies } = await setupStagedOrder(page, {
      preview: {
        stagedParts: [],
        appointment: { startAt: '2030-01-08T08:00:00Z', bayName: 'Hebebühne 2' },
        estimates: [{ versionNumber: 1, status: 'SENT' }],
        reservedParts: [{ lineItemId: 'line-1', description: 'Bremsbelagsatz', quantity: 2, unit: 'pcs' }],
      },
    })
    const open = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE', tasks: STAGED_TASKS })
    const cancelled = {
      ...open,
      status: 'CANCELLED',
      cancelled_at: '2026-01-01T10:00:00Z',
      cancelledByName: 'Maria Muster',
      cancel_reason: 'CUSTOMER_CANCELLED',
      cancel_note: null,
      cancelReopenOffered: true,
    }
    let current: unknown = open
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ status: 200, json: current }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), (route) => {
      cancelBodies.push(route.request().postDataJSON())
      current = cancelled
      return route.fulfill({ status: 200, json: current })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/reopen-cancelled`), (route) => {
      current = open
      return route.fulfill({
        status: 200,
        json: {
          order: open,
          conflicts: {
            bayName: 'Hebebühne 2',
            appointmentPast: false,
            parts: [{ description: 'Bremsbelagsatz', quantity: 2 }],
            estimateWithdrawn: true,
            customerNotified: false,
          },
        },
      })
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByTestId('order-status-trigger').click()
    await page.getByTestId('order-status-item-workOrder.cancel').click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('cancel-order-losses')).toContainText('Hebebühne 2')
    await dialog.getByRole('radio', { name: 'Kunde abgesagt' }).check()
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(fits, 'dialog overflows viewport').toBe(true)
    await testInfo.attach('aut4028-cancel-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Stornieren' }).click()

    const line = page.getByTestId('order-cancelled-line')
    await expect(line).toContainText('von Maria Muster · Kunde abgesagt')
    expect(cancelBodies).toEqual([{ reason: 'CUSTOMER_CANCELLED' }])
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await testInfo.attach('aut4028-cancelled-header-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Rückgängig' }).click()
    await expect(page.getByText('Storno aufgehoben – bitte prüfen')).toBeVisible()
    await expect(page.getByText('Platz Hebebühne 2 belegt: neu einplanen', { exact: false })).toBeVisible()
    await expect(line).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await testInfo.attach('aut4028-cancel-undone-conflicts-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})

test.describe('AUT-3202: stop started work', () => {
  test('WHEN started work is stopped THEN reason and billing are sent from a dialog that fits 375px', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await setupStagedOrder(page, {
      preview: { stagedParts: [], trackedMinutes: 95, suggestedHourlyRate: 90 },
    })
    const started = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'IN_PROGRESS', tasks: [] })
    const abortBodies: unknown[] = []
    let current: typeof started = started
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ status: 200, json: current }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/abort`), (route) => {
      abortBodies.push(route.request().postDataJSON())
      current = { ...started, status: 'COMPLETED', aborted_at: '2026-01-01T10:00:00Z', abort_reason: 'Kunde holt das Auto ab' } as typeof started
      return route.fulfill({ status: 200, json: current })
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByTestId('order-status-trigger').click()
    await page.getByTestId('order-status-item-workOrder.abort').click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('textbox', { name: 'Grund' }).fill('Kunde holt das Auto ab')
    await dialog.getByRole('radio', { name: 'Nur Arbeitszeit berechnen (1:35 h)' }).check()
    await expect(dialog.getByRole('textbox', { name: 'Stundensatz netto' })).toHaveValue('90,00')
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(fits, 'dialog overflows viewport').toBe(true)
    await testInfo.attach('aut3202-stop-work-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Abbrechen bestätigen' }).click()
    await expect(page.getByTestId('document-notices').getByText('Kunde holt das Auto ab').first()).toBeVisible()
    await openOrderNotices(page)
    await expect(page.getByTestId('order-abort-notice')).toBeVisible()
    await expect(page.getByTestId('order-abort-notice')).toContainText('Kunde holt das Auto ab')
    expect(abortBodies).toEqual([
      { reason: 'Kunde holt das Auto ab', charge: 'TIME', returnLocations: [], hourlyRate: 90, timeLineLabel: 'Arbeitszeit' },
    ])
    expect(errors).toEqual([])
  })
})
