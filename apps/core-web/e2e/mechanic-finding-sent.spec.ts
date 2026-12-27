import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { expectNoPageScroll } from './utils/phone-layout'

const TASK_ID = '22222222-2222-2222-2222-222222222222'

function taskBody(mechanicNotes: string) {
  return JSON.stringify({
    taskId: TASK_ID,
    taskTitle: 'Bremsbeläge vorne erneuern',
    taskStatus: 'IN_PROGRESS',
    mechanicNotes,
    orderId: 'order-1',
    orderNumber: 'WO-2026-0001',
    reportedComplaint: 'Bremsen quietschen',
    odometer: 80000,
    vehicle: { id: 'v1', make: 'BMW', model: '320d', year: 2022, vin: 'VIN123', plate: 'W-TEST-1' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    lineItems: [],
    createdAt: '2026-04-28T10:00:00.000Z',
    updatedAt: '2026-04-28T10:00:00.000Z',
  })
}

test.describe('Mechanic finding sent state', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('shows sent time and status and blocks resending unchanged text', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Mechanic')
    const notes = 'Bremsscheiben unter Mindestmaß'
    let findingPosts = 0

    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: taskBody(notes) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/diagnostics`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ taskId: TASK_ID, mechanicNotes: notes }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/findings`),
      async (route) => {
        findingPosts += 1
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            proposalId: 'p1',
            traceId: 't1',
            actionType: 'workshop_order.mechanic_finding',
            status: 'PENDING',
            createdAt: '2026-12-08T07:41:00.000Z',
          }),
        })
      },
    )

    // The finding is sent on this day; on any other day the note also names the date.
    await page.clock.setFixedTime(new Date('2026-12-08T09:00:00.000Z'))
    await corePage.navigate(`/mechanic/tasks/${TASK_ID}`)

    const diag = DE_WORKSHOP.mechanic.taskDetail.diagnostics
    const send = page.getByRole('button', { name: diag.sendFinding })
    await send.click()

    const status = page.getByRole('status').filter({ hasText: 'Befund gesendet um 08:41' })
    await expect(status).toContainText('wartet auf Berater')
    const addition = page.getByRole('button', { name: diag.sendAddition })
    await expect(addition).toBeDisabled()
    expect(findingPosts).toBe(1)

    await status.scrollIntoViewIfNeeded()
    await testInfo.attach('mechanic-finding-sent-pending-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN "Sicherheitsmangel" is tapped THEN the finding is sent with the mark', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Mechanic')
    const notes = 'Traggelenk links ausgeschlagen'
    const sent: unknown[] = []
    const json = (body: string, status = 200) => ({ status, contentType: 'application/json', body })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
      route.fulfill(json(taskBody(notes))),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/diagnostics`), (route) =>
      route.fulfill(json(JSON.stringify({ taskId: TASK_ID, mechanicNotes: notes }))),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/findings`), (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill(json(JSON.stringify({ proposalId: 'p1', status: 'PENDING', createdAt: '2026-12-08T07:41:00.000Z' }), 201))
    })

    await corePage.navigate(`/mechanic/tasks/${TASK_ID}`)

    const diag = DE_WORKSHOP.mechanic.taskDetail.diagnostics
    const toggle = page.getByRole('button', { name: diag.safetyDefect })
    await expect.poll(async () => Math.round((await toggle.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expectNoPageScroll(page)
    await toggle.scrollIntoViewIfNeeded()
    await testInfo.attach('mechanic-finding-safety-mark-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: diag.sendFinding }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Befund gesendet' })).toBeVisible()
    expect(sent).toEqual([expect.objectContaining({ safety_defect: true })])
  })
})
