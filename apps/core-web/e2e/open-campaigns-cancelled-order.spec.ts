import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockPlannedRecall, NEXT_ORDER, ORDER_NUMBER, recall, TASK } from './utils/open-campaigns-release-mocks'
import { trackErrors } from './utils/track-errors'
import { openTaskMenu } from './utils/workshop-order-page'

/**
 * AUT-3659: after the planned order is cancelled, or its campaign task is deleted, the open actions list
 * shows the recall as open again without a reload, with matching counters. The server side is proven by
 * `apps/core-api/test/aut3659-cancelled-order-notices.e2e-spec.ts`.
 */
test.use({ viewport: { width: 375, height: 844 } })

async function expectCounters(card: Locator, open: number, planned: number) {
  await expect(card).toContainText(`${deVehicles.openCampaigns.counts.open} ${open}`)
  await expect(card).toContainText(`${deVehicles.openCampaigns.counts.planned} ${planned}`)
}

/** Viewport screenshot with the element centred, clear of the bottom navigation and without toasts. */
async function attachCentred(page: Page, testInfo: TestInfo, element: Locator, name: string) {
  await page.mouse.move(0, 0)
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
  await element.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await expect(element).toBeInViewport({ ratio: 1 })
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** Releases the planned recall on the order page, returns to the cached list and checks the counters. */
async function releaseAndReturn(page: Page, release: () => Promise<void>) {
  await mockPlannedRecall(page)
  await page.goto('/vehicles/open-campaigns')
  const list = page.getByTestId('open-campaigns-list')
  const card = page.getByTestId('open-campaigns-action')
  const addToOrder = list.getByRole('button', { name: deVehicles.openCampaigns.addToOrder })
  const planned = list.getByRole('link', { name: `Geplant: Auftrag ${ORDER_NUMBER}` })
  await expectCounters(card, 0, 1)
  await expect(addToOrder).toHaveCount(0)
  await planned.click()

  await release()

  // Back inside the app, so the cached list must have been invalidated by the release.
  await page.goBack()
  await expectCounters(card, 1, 0)
  await expect(addToOrder).toBeVisible()
  await expect(planned).toHaveCount(0)
  return { list, card, addToOrder }
}

async function selectOpenFilter(page: Page) {
  await page.getByLabel(deVehicles.openCampaigns.filters.state).selectOption('OPEN')
  await expect(page.getByTestId('open-campaigns-total')).toHaveText('Treffer: 1')
  await expect(page.getByTestId('open-campaigns-list').getByText(recall.title)).toBeVisible()
}

test('375px: cancelling the planned order puts the recall back to open and it can be planned again', async ({
  page,
}, testInfo) => {
  const errors = trackErrors(page)
  const { list, card, addToOrder } = await releaseAndReturn(page, async () => {
    await page.getByTestId('order-status-trigger').click()
    await page.getByTestId('order-status-item-workOrder.cancel').click()
    await page.getByRole('alertdialog').getByRole('radio', { name: 'Kunde abgesagt' }).check()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()
    await expect(page.locator('header').filter({ hasText: ORDER_NUMBER })).toContainText('Storniert')
  })
  await attachCentred(page, testInfo, card, 'open-campaigns-after-cancel-counters-de-375')
  await selectOpenFilter(page)
  await attachCentred(page, testInfo, addToOrder, 'open-campaigns-after-cancel-open-filter-de-375')

  await page.getByLabel(deVehicles.openCampaigns.filters.state).selectOption('active')
  await addToOrder.click()
  const replanned = list.getByRole('link', { name: `Geplant: Auftrag ${NEXT_ORDER.order_number}` })
  await expect(replanned).toBeVisible()
  await attachCentred(page, testInfo, replanned, 'open-campaigns-after-cancel-replanned-de-375')
  expect(errors).toEqual([])
})

test('375px: deleting the campaign task on the order puts the recall back to open', async ({ page }, testInfo) => {
  const { card, addToOrder } = await releaseAndReturn(page, async () => {
    await page.locator('[data-workshop-task-row="true"]').filter({ hasText: TASK.title }).first().click()
    await (await openTaskMenu(page, TASK.title)).getByRole('menuitem', { name: deWorkshop.taskList.deleteTask }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: deWorkshop.orderDetail.deleteTask }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-workshop-task-row="true"]')).toHaveCount(0)
  })
  await attachCentred(page, testInfo, card, 'open-campaigns-after-task-delete-counters-de-375')
  await selectOpenFilter(page)
  await attachCentred(page, testInfo, addToOrder, 'open-campaigns-after-task-delete-open-filter-de-375')
})
