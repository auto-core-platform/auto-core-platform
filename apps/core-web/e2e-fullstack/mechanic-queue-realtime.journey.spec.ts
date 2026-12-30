import { expect, test } from '@playwright/test'
import { E2E_FULLSTACK_BIN_PART_NAME, E2E_FULLSTACK_BIN_PART_SKU } from '../../core-api/test/e2e-fullstack/constants.ts'
import { ok, openTabletAndOffice, VIEWPORTS } from './mechanic-queue-realtime.support.ts'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-3186: the open mechanic tablet follows what the office does, without a reload. */
for (const viewport of VIEWPORTS) {
  test(`new and reassigned work appears in and leaves the open queue at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const session = await openTabletAndOffice(browser, testInfo, viewport)
    const { tablet, fixture } = session
    try {
      const title = `Kupplung ${session.stamp}`
      const { orderId } = await session.createOrder(title, 'Kupplung rutscht')
      await expect(tablet.getByText(title)).toHaveCount(0)

      await session.assign(orderId, fixture.mechanicEmployeeId)
      await expect(tablet.getByRole('heading', { name: title })).toBeVisible({ timeout: 20_000 })
      await session.notice('newWork', title)
      await session.shot('mechanic-live-new-work')

      await session.noticesGone()
      await session.assign(orderId, null)
      await expect(tablet.getByRole('heading', { name: title })).toHaveCount(0, { timeout: 20_000 })
      await session.shot('mechanic-live-reassigned-away')
      expect(session.errors).toEqual([])
    } finally {
      await session.close()
    }
  })

  test(`the open task takes over position, complaint and staged parts and keeps typed input at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const session = await openTabletAndOffice(browser, testInfo, viewport)
    const { tablet, office, headers, fixture } = session
    try {
      const title = `Bremsen ${session.stamp}`
      const { orderId, task } = await session.createOrder(title, 'Bremsen erneuern')
      const locations = await ok<{ id: string; type: string }[]>(await office.get('/api/inventory/locations', { headers }))
      const tote = await ok<{ id: string }>(
        await office.post('/api/inventory/locations', {
          headers,
          data: { name: `Kiste ${session.stamp}`, code: `TOTE-${session.stamp}`, type: 'staging_tote', parentId: locations.find((location) => location.type === 'warehouse')!.id },
        }),
      )
      // The seeded bin part has pickable stock.
      const part = await ok<{ itemId: string }>(await office.get(`/api/inventory/sku-lookup/${E2E_FULLSTACK_BIN_PART_SKU}`, { headers }))

      await session.assign(orderId, fixture.mechanicEmployeeId)
      await tablet.getByRole('link', { name: title }).click()
      await expect(tablet.getByText('Bremsen erneuern')).toBeVisible()
      const note = tablet.getByRole('textbox').first()
      await note.fill('Beläge vorne verschlissen')
      await tablet.getByRole('button', { name: workshopDe.mechanic.taskDetail.parts.request }).click()
      const partSearch = tablet.getByRole('dialog').locator('#part-search')
      await partSearch.fill('Bremsbelag hinten')

      await ok(
        await office.patch(`/api/workshop/orders/${orderId}/tasks/${task.id}/line-items`, {
          headers,
          data: {
            expectedLineItemsVersion: task.lineItemsVersion,
            items: [{ type: 'PART', itemNo: E2E_FULLSTACK_BIN_PART_SKU, description: E2E_FULLSTACK_BIN_PART_NAME, qty: 1, unitPrice: 12, catalogItemId: part.itemId }],
          },
        }),
      )
      await ok(await office.patch(`/api/workshop/orders/${orderId}`, { headers, data: { reportedIssue: 'Nur Diagnose' } }))
      await expect(tablet.getByText('Nur Diagnose')).toBeVisible({ timeout: 20_000 })
      await expect(tablet.getByText(E2E_FULLSTACK_BIN_PART_NAME).first()).toBeVisible({ timeout: 20_000 })
      await expect(partSearch).toHaveValue('Bremsbelag hinten')
      await session.shot('mechanic-live-dialog-kept')
      await tablet.keyboard.press('Escape')
      await expect(tablet.getByRole('dialog')).toHaveCount(0)
      await expect(note).toHaveValue('Beläge vorne verschlissen')
      await tablet.getByText('Nur Diagnose').scrollIntoViewIfNeeded()
      await session.shot('mechanic-live-task-changed-note-kept')

      await session.noticesGone()
      const detail = await ok<{ tasks: { id: string; lineItems: { id: string }[] }[] }>(
        await office.get(`/api/workshop/orders/${orderId}`, { headers }),
      )
      const lineId = detail.tasks.find((candidate) => candidate.id === task.id)!.lineItems[0]!.id
      await ok(
        await office.post(`/api/workshop/orders/${orderId}/pick-parts`, {
          headers,
          data: { destinationLocationId: tote.id, items: [{ workshopTaskLineItemId: lineId, quantity: 1 }] },
        }),
      )
      const staged = tablet.getByText(workshopDe.mechanic.taskDetail.parts.status.STAGED, { exact: true })
      await expect(staged).toBeVisible({ timeout: 20_000 })
      await staged.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await session.notice('partsReady', title)
      await session.shot('mechanic-live-parts-ready')
      expect(session.errors).toEqual([])
    } finally {
      await session.close()
    }
  })

  test(`the open task of a cancelled order loses its Start button at ${viewport.name} px`, async ({ browser }, testInfo) => {
    const session = await openTabletAndOffice(browser, testInfo, viewport)
    const { tablet, office, headers, fixture } = session
    try {
      const title = `Storno ${session.stamp}`
      const { orderId, task } = await session.createOrder(title, 'Ölservice')
      await session.assign(orderId, fixture.mechanicEmployeeId)
      await tablet.getByRole('link', { name: title }).click()
      await expect(tablet).toHaveURL(`/mechanic/tasks/${task.id}`)
      const start = tablet.getByRole('button', { name: workshopDe.mechanic.taskDetail.header.start, exact: true })
      await expect(start).toBeVisible()

      session.expected.goneTask = true
      await ok(await office.post(`/api/workshop/orders/${orderId}/cancel`, { headers, data: { reason: 'DUPLICATE' } }))
      await expect(tablet.getByText(workshopDe.mechanic.taskDetail.notFound)).toBeVisible({ timeout: 20_000 })
      await expect(start).toHaveCount(0)
      await session.shot('mechanic-live-cancelled')
      await tablet.getByRole('button', { name: workshopDe.mechanic.taskDetail.backToQueue }).click()
      await expect(tablet.getByRole('heading', { name: workshopDe.mechanic.queue.title })).toBeVisible()
      await expect(tablet.getByText(title)).toHaveCount(0)
      expect(session.errors).toEqual([])
    } finally {
      await session.close()
    }
  })
}
