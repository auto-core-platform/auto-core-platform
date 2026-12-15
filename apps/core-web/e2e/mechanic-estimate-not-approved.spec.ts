import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2405: the last task of an order with an unapproved estimate cannot be completed by the mechanic; the hint says so. */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})
const detail = deWorkshop.mechanic.taskDetail

const taskDetail = {
  taskId: TASK_ID,
  taskTitle: 'Demo task',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: {
    id: 'v1',
    make: 'VW',
    model: 'Golf',
    year: 2018,
    plate: 'W-12345AB',
    vin: 'VIN123',
  },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-08-27',
  partLines: [],
  updatedAt: '2026-08-27T10:00:00.000Z',
  hasOpenLaborEntry: true,
  mechanicNotes: '',
  odometer: 80000,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
}

test.describe('Mechanic completes last task without approved estimate (AUT-2405)', () => {
  test('shows the mechanic hint and keeps the task running at 375px', async ({ page }, testInfo) => {
    let completeCalls = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [taskDetail] })))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(taskDetail)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (route) => {
      completeCalls += 1
      return route.fulfill(
        json(
          {
            statusCode: 409,
            code: 'WORKSHOP_ESTIMATE_NOT_APPROVED',
            message: 'The estimate was not approved.',
          },
          409,
        ),
      )
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await page.getByRole('button', { name: detail.header.complete }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: detail.complete.confirm }).click()

    // The dialog closes: a retry cannot succeed, and the hint must not sit behind its overlay.
    await expect(page.getByRole('alertdialog')).toBeHidden()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: detail.lifecycle.toast.estimateNotApproved })
    await expect(toast).toBeVisible()
    // The toast fades in: capture it only once it is fully opaque so the text is readable.
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(page.getByText('Freigabe erfassen oder mit Begründung fortfahren')).toHaveCount(0)
    expect(completeCalls).toBe(1)
    await expect(page.getByRole('button', { name: detail.header.pause })).toBeVisible()
    await testInfo.attach('aut-2405-mechanic-estimate-not-approved-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
})
