import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { openLineDetails, openTaskMenu } from './utils/workshop-order-page'

/**
 * AUT-3125: Staged and consumed workshop parts return to stock.
 * Covers partial/full return ("Zurück ins Lager"), 1-step line removal with returnLocationId,
 * consumed-part rejection ("Entnahme zuerst zurücknehmen") instead of fake version conflict,
 * and task deletion rejection with specific error codes.
 */

const ORDER_ID = 'order-aut-3125'
const TASK_ID = 'TASK-1'
const LINE_ID = 'l-1'
const BIN_ID = '11111111-1111-4111-8111-111111111111'

const RETURN_STAGED_POST = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}/line-items/${LINE_ID}/return-staged$`)
const LINE_ITEMS_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}/line-items$`)
const TASK_DELETE = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}$`)

function buildLocations() {
  return [
    { id: 'wh-1', code: 'HL', name: 'Hauptlager', type: 'warehouse', parent_id: null, is_active: true },
    { id: BIN_ID, code: 'A-01', name: 'Regal A, Fach 01', type: 'bin', parent_id: 'wh-1', is_active: true },
  ]
}

function buildOrder(state: 'STAGED' | 'CONSUMED' | 'REMOVED', qty = 2) {
  const lineItems =
    state === 'REMOVED'
      ? []
      : [
          {
            id: LINE_ID,
            type: 'PART' as const,
            itemNo: 'BP-1014-ZF',
            description: 'Bremsbelag vorne',
            qty,
            pickedQty: qty,
            stagedQty: state === 'STAGED' ? qty : 0,
            consumedQty: state === 'CONSUMED' ? qty : 0,
            returnLocationId: state === 'STAGED' ? BIN_ID : null,
            returnLocationLabel: state === 'STAGED' ? 'A-01 — Regal A, Fach 01' : null,
            unitPrice: 48,
            catalogItemId: 'cat-1',
            partExecutionStatus: state,
            blocksCompletion: state === 'STAGED',
          },
        ]

  return {
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0070', status: 'IN_PROGRESS' }),
    tasks: [
      {
        id: TASK_ID,
        title: 'Bremsen vorne',
        done: false,
        status: 'IN_PROGRESS' as const,
        lineItemsVersion: 1,
        lineItems,
        mechanicNotes: '',
      },
    ],
  }
}

async function setupRoutes(page: Page, initialState: 'STAGED' | 'CONSUMED') {
  let state: 'STAGED' | 'CONSUMED' | 'REMOVED' = initialState
  let qty = 2
  const calls = {
    returnStaged: [] as unknown[],
    lineItemsPatch: [] as unknown[],
  }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(buildOrder(state, qty))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json(buildLocations())))

  await page.route(RETURN_STAGED_POST, async (route) => {
    const body = route.request().postDataJSON() as { returnLocationId: string; quantity?: number }
    calls.returnStaged.push(body)
    const returned = body.quantity ?? qty
    qty = Math.max(0, qty - returned)
    if (qty === 0) state = 'REMOVED'
    await route.fulfill(json({ id: LINE_ID, returned, remainingStaged: qty }))
  })

  await page.route(LINE_ITEMS_PATCH, async (route) => {
    const body = route.request().postDataJSON() as { returnLocationId?: string; items: unknown[] }
    calls.lineItemsPatch.push(body)
    if (state === 'CONSUMED') {
      await route.fulfill(
        json(
          {
            statusCode: 409,
            code: 'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE',
            message: 'Entnahme zuerst zurücknehmen, bevor die Menge gesenkt oder die Position entfernt wird.',
          },
          409,
        ),
      )
      return
    }
    if (body.items.length === 0 && body.returnLocationId) {
      state = 'REMOVED'
      await route.fulfill(json(buildOrder('REMOVED', 0)))
      return
    }
    await route.fulfill(json(buildOrder(state, qty)))
  })

  await page.route(TASK_DELETE, async (route) => {
    await route.fulfill(
      json(
        {
          statusCode: 409,
          code: 'WORKSHOP_TASK_HAS_CONSUMED_PARTS',
          message: 'Entnahme zuerst zurücknehmen, bevor die Aufgabe gelöscht wird.',
        },
        409,
      ),
    )
  })

  return calls
}

async function openExpandedTask(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  const taskRow = page.getByText('Bremsen vorne').first()
  await expect(taskRow).toBeVisible()
  await taskRow.click()
  await expect(page.getByText('Bremsbelag vorne', { exact: true })).toBeVisible()
}

/** Removes the only line of the task with the "⋯" at its end. */
async function removeLine(page: Page) {
  await page.getByRole('button', { name: 'Mehr zu Bremsbelag vorne' }).click()
  await page.getByRole('menuitem', { name: 'Position entfernen' }).click()
}

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Workshop order: staged part return to stock (AUT-3125, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN 2 staged parts exist and user returns 1 THEN partial return books to origin bin and updates qty', async ({
      page,
    }, testInfo) => {
      const calls = await setupRoutes(page, 'STAGED')
      await openExpandedTask(page)

      await openLineDetails(page, 'Bremsbelag vorne')
      await page.getByRole('button', { name: /Zurück ins Lager/ }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      const qtyInput = dialog.getByLabel(/Rückgabemenge/)
      await qtyInput.fill('1')
      await dialog.getByLabel('Nein, nicht benötigt').check()
      await expect(dialog.getByRole('status')).toHaveText('Neue Menge der Position: 1')
      await testInfo.attach(`staged-part-return-choice-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: 'Zurückbuchen' }).click()

      await expect(page.getByText('Teil ins Lager zurückgebucht.')).toBeVisible()
      expect(calls.returnStaged).toEqual([{ returnLocationId: BIN_ID, quantity: 1, stillNeeded: false }])
      await expect(page.getByText(/Bereitgelegt, nicht entnommen: BP-1014-ZF Bremsbelag vorne × 1/)).toBeVisible()

      await testInfo.attach(`staged-part-partial-returned-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Workshop order: 1-step remove and consumed rejections (AUT-3125)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('WHEN deleting a staged line THEN confirmation names origin bin and removes line in 1 step', async ({
    page,
  }, testInfo) => {
    const calls = await setupRoutes(page, 'STAGED')
    await openExpandedTask(page)

    await removeLine(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('2 Stk. zurück nach A-01 — Regal A, Fach 01 und Position entfernen?')).toBeVisible()

    await testInfo.attach('staged-part-remove-confirm-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Zurückbuchen & entfernen' }).click()
    expect(calls.lineItemsPatch).toHaveLength(1)
    expect(calls.lineItemsPatch[0]).toMatchObject({ returnLocationId: BIN_ID, items: [] })
    await expect(page.getByText('Bremsbelag vorne')).toHaveCount(0)

    await testInfo.attach('staged-part-removed-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN deleting a consumed line THEN message says undo issue first (never changed by another person)', async ({
    page,
  }, testInfo) => {
    await setupRoutes(page, 'CONSUMED')
    await openExpandedTask(page)

    await openLineDetails(page, 'Bremsbelag vorne')
    await expect(page.getByRole('button', { name: /Entnahme zurücknehmen/ })).toBeVisible()
    await removeLine(page)

    await expect(
      page.getByText('Entnahme zuerst zurücknehmen, bevor die Menge gesenkt oder die Position entfernt wird.').first(),
    ).toBeVisible()
    await expect(page.getByText(/von einer anderen Person geändert/)).toHaveCount(0)

    await testInfo.attach('consumed-part-undo-required-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN deleting a task with consumed parts THEN message says undo issue first', async ({ page }, testInfo) => {
    await setupRoutes(page, 'CONSUMED')
    await openExpandedTask(page)

    await (await openTaskMenu(page, 'Bremsen vorne')).getByRole('menuitem', { name: 'Aufgabe löschen' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Aufgabe löschen' }).click()

    await expect(page.getByText('Entnahme zuerst zurücknehmen, bevor die Aufgabe gelöscht wird.')).toBeVisible()
    await expect(page.getByText(/von einer anderen Person geändert/)).toHaveCount(0)

    await testInfo.attach('task-delete-consumed-blocked-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/** AUT-4067: a second session saved another price while this one still shows the old one. */
test.describe('Workshop order: price saved by two sessions (AUT-4067)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a colleague saved another price first THEN both values stay visible and Übernehmen saves the own one', async ({ page }, testInfo) => {
    let unitPrice = 48
    let version = 1
    const sent: number[] = []
    const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const order = () => {
      const base = buildOrder('STAGED')
      const [task] = base.tasks
      return { ...base, tasks: [{ ...task, lineItemsVersion: version, lineItems: [{ ...task.lineItems[0], unitPrice }] }] }
    }
    await setupRoutes(page, 'STAGED')
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order())))
    await page.route(LINE_ITEMS_PATCH, async (route) => {
      const body = route.request().postDataJSON() as { expectedLineItemsVersion: number; items: Array<{ unitPrice: number }> }
      sent.push(body.items[0].unitPrice)
      if (body.expectedLineItemsVersion !== version) {
        await route.fulfill(json({ statusCode: 409, code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT', message: 'Changed' }, 409))
        return
      }
      unitPrice = body.items[0].unitPrice
      version += 1
      await route.fulfill(json(order()))
    })
    await openExpandedTask(page)

    // The colleague saves 150; this page still shows 48.
    unitPrice = 150
    version = 2
    const price = page.getByLabel('Einzelpreis für Position Bremsbelag vorne')
    await price.fill('120')
    await price.blur()

    const notice = page.getByRole('alert').filter({ hasText: 'Deine Eingabe' })
    await expect(notice).toContainText(/gespeichert: .*150,00.*Deine Eingabe: .*120,00/)
    await expect(price).toHaveValue('150,00')
    await notice.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('line-price-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await notice.getByRole('button', { name: 'Übernehmen' }).click()
    await expect(price).toHaveValue('120,00')
    await expect(notice).toHaveCount(0)
    expect(sent).toEqual([120, 120])
  })
})
