import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'

const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'

test.describe('Mechanic queue card navigation', () => {
  test('clicking a queue card with a real mouse navigates to the task detail page', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Mechanic')

    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              taskId: TASK_ID,
              taskTitle: 'QA Labor Test Task',
              taskStatus: 'NOT_STARTED',
              orderId: 'order-1',
              orderNumber: 'WO-2026-0004',
              reportedComplaint: null,
              vehicle: {
                id: 'v1',
                make: 'VW',
                model: 'Golf VII',
                year: 2018,
                plate: 'W-12345AB',
              },
              bay: null,
              sequence: 1,
              scheduledDate: null,
              partLines: [],
              updatedAt: '2026-08-27T10:00:00.000Z',
            },
          ],
        }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          taskId: TASK_ID,
          taskTitle: 'QA Labor Test Task',
          taskStatus: 'NOT_STARTED',
          mechanicNotes: '',
          orderId: 'order-1',
          orderNumber: 'WO-2026-0004',
          reportedComplaint: null,
          odometer: 80000,
          vehicle: {
            id: 'v1',
            make: 'VW',
            model: 'Golf VII',
            year: 2018,
            vin: 'VIN123',
            plate: 'W-12345AB',
          },
          bay: null,
          sequence: 1,
          scheduledDate: null,
          lineItems: [],
          createdAt: '2026-08-27T10:00:00.000Z',
          updatedAt: '2026-08-27T10:00:00.000Z',
        }),
      })
    })

    await corePage.navigate('/mechanic/queue')

    await expect(page.getByRole('heading', { name: DE_WORKSHOP.mechanic.queue.title })).toBeVisible()
    await expect(page.getByText('QA Labor Test Task')).toBeVisible()
    await expect(page.getByText('Aufgabe 1')).toBeVisible()
    await expect(page.getByText('WO-2026-0004')).toBeVisible()
    await expect(page.getByText('W-12345AB')).toBeVisible()

    const urlBefore = page.url()
    await page.getByRole('link', { name: /QA Labor Test Task/ }).click({ button: 'left' })

    await expect(async () => {
      expect(page.url()).not.toBe(urlBefore)
      expect(page.url()).toContain(`/mechanic/tasks/${TASK_ID}`)
    }).toPass({ timeout: 5000 })
  })

  test('Gehen with running task time: queue shows no running task afterwards (AUT-1478)', async ({ page }, testInfo) => {
    let punched = false
    const item = (status: string) => ({
      taskId: TASK_ID,
      taskTitle: 'Batterie testen',
      taskStatus: status,
      orderId: 'order-1',
      orderNumber: 'WO-2026-0009',
      reportedComplaint: null,
      vehicle: { id: 'v1', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' },
      bay: null,
      sequence: 1,
      scheduledDate: null,
      partLines: [],
      updatedAt: '2026-08-27T10:00:00.000Z',
    })
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(json({ data: [item(punched ? 'PAUSED' : 'IN_PROGRESS')] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), async (route) => {
      if (route.request().method() === 'POST') {
        punched = true
        await route.fulfill(json({ state: 'CLOCKED_OUT', event: { id: 'evt-1', type: 'CLOCK_OUT', occurredAt: '2026-08-27T10:02:00.000Z' } }))
        return
      }
      await route.fulfill(
        json({
          state: punched ? 'CLOCKED_OUT' : 'CLOCKED_IN',
          timezone: 'Europe/Vienna',
          lastEvent: null,
          todayEvents: [],
        }),
      )
    })

    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')
    await expect(page.getByText('Batterie testen')).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toBeVisible()

    await page.getByRole('button', { name: 'Gehen' }).click()

    await expect(page.getByText('Batterie testen')).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toHaveCount(0)
    // AUT-1381: receipt with the punch time (12:02 Vienna) and a polite live region for the badge.
    await expect(page.locator('[data-sonner-toast]').getByText('Ausgestempelt um 12:02')).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Ausgestempelt' })).toHaveCount(1)
    await testInfo.attach('mechanic-queue-punch-confirmation-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await testInfo.attach('mechanic-queue-after-gehen-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
