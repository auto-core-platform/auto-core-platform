import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

/**
 * AUT-3001: the workshop manager sees clocked task time that lies outside the attendance as "Prüfen" and corrects it
 * with a reason. Dates come from the real clock in the tenant time zone, never from literals.
 */
const ZONE = 'Europe/Vienna'
const ORDER_ID = 'WS-AUT-3001'
const vehicle = { make: 'Skoda', model: 'Octavia' }
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const labor = deWorkshop.taskList.labor

const day = formatLocalDateInZone(new Date(Date.now() - 86_400_000), ZONE)
const atVienna = (time: string) => {
  const [year, month, date] = day.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, year, month, date, hour, minute).toISOString()
}

type Entry = { id: string; employeeId: string; employeeName: string; startedAt: string; endedAt: string | null; pauseReason: string | null; needsReview: boolean }

async function mockOrder(page: Page, entries: Entry[], patch?: (body: Record<string, unknown>) => { status: number; body: unknown }) {
  const workshop = new WorkshopPOM(page)
  const sent: Record<string, unknown>[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, []))))
  await page.route(/\/api\/workshop\/orders\/[^/]+\/tasks\/[^/]+\/labor-entries\/[^/]+$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    sent.push(body)
    const answer = patch?.(body) ?? { status: 200, body: entries[0] }
    await route.fulfill(json(answer.body, answer.status))
  })
  await page.route(/\/api\/workshop\/orders\/[^/]+\/tasks\/[^/]+\/labor-entries$/, (route) => route.fulfill(json(entries)))
  await workshop.gotoOrder(ORDER_ID)
  await workshop.openTask('General Inspection')
  return sent
}

const forgotten = (): Entry => ({ id: 'labor-1', employeeId: 'emp-1', employeeName: 'Max Mechaniker', startedAt: atVienna('08:00'), endedAt: atVienna('23:59'), pauseReason: 'AUTO_SHIFT_CLOSE', needsReview: true })

for (const width of [375, 1280]) {
  test.describe(`AUT-3001 Auftragszeit korrigieren (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN time runs past the attendance THEN the entry is marked "Prüfen"', async ({ page }, testInfo) => {
      await mockOrder(page, [forgotten()])
      const section = page.getByTestId(/^task-labor-entries-/)
      await expect(section).toContainText('Max Mechaniker')
      await expect(section.getByText(labor.review, { exact: true })).toBeVisible()
      await section.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut3001-labor-entry-review-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the manager corrects the end with a reason THEN it is sent and the mark is gone', async ({ page }, testInfo) => {
      const entries = [forgotten()]
      const sent = await mockOrder(page, entries, () => {
        entries[0] = { ...entries[0], endedAt: atVienna('16:00'), needsReview: false }
        return { status: 200, body: entries[0] }
      })
      await page.getByRole('button', { name: labor.correct }).click()
      const dialog = page.getByTestId('labor-entry-dialog')
      await expect(dialog.getByText(labor.reasonMissing)).toBeVisible()
      await expect(dialog.getByRole('button', { name: labor.submit })).toBeDisabled()
      await testInfo.attach(`aut3001-labor-correct-reason-missing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByLabel(labor.end, { exact: true }).fill('16:00')
      await dialog.getByLabel(labor.reason, { exact: true }).fill('Ausstempeln vergessen')
      await dialog.getByRole('button', { name: labor.submit }).click()
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]).toEqual({ endedAt: atVienna('16:00'), reason: 'Ausstempeln vergessen' })
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText(labor.review, { exact: true })).toHaveCount(0)
      await testInfo.attach(`aut3001-labor-corrected-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the server refuses the correction THEN the dialog shows the error', async ({ page }, testInfo) => {
      await mockOrder(page, [forgotten()], () => ({ status: 400, body: { statusCode: 400, message: 'The end must be after the start' } }))
      await page.getByRole('button', { name: labor.correct }).click()
      const dialog = page.getByTestId('labor-entry-dialog')
      await dialog.getByLabel(labor.end, { exact: true }).fill('07:00')
      await dialog.getByLabel(labor.reason, { exact: true }).fill('Test')
      await dialog.getByRole('button', { name: labor.submit }).click()
      await expect(dialog.getByRole('alert')).toBeVisible()
      await testInfo.attach(`aut3001-labor-correct-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a task has no clocked time THEN the empty state is shown', async ({ page }, testInfo) => {
      await mockOrder(page, [])
      await expect(page.getByText(labor.empty)).toBeVisible()
      await page.getByText(labor.empty).evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut3001-labor-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
