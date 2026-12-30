import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockPlannerApi } from './utils/planner-mocks'
import { createMockBay, createMockPlannerBooking } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const P = deWorkshop.planner
const DATE = '2026-08-21'
const BAYS = [1, 2, 3, 4].map((n) => createMockBay({ id: `bay-${n}`, name: `Bühne ${n}`, sortOrder: n, isActive: true }))

/** `count` appointments of one day, every 10 minutes from 07:00 Vienna time, so that they run past 15:00. */
function appointments(count: number) {
  const first = Date.parse(`${DATE}T05:00:00.000Z`)
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(first + index * 10 * 60_000).toISOString()
    return createMockPlannerBooking({
      id: `order-${index + 1}`,
      orderId: `order-${index + 1}`,
      bayId: `bay-${(index % 4) + 1}`,
      mechanicName: ['Anna Berger', 'Ben Huber'][index % 2],
      scheduledStartAt: start,
      scheduledEndAt: new Date(Date.parse(start) + 60 * 60_000).toISOString(),
      customer: { id: `cust-${index}`, displayName: `Kunde ${index + 1}` },
      vehicle: { id: `veh-${index}`, make: 'VW', model: 'Golf', year: 2020, plate: `W-${1000 + index}` },
      reportedIssue: 'Service und Bremsen prüfen',
      pickupPromisedAt: `${DATE}T16:00:00.000Z`,
    })
  })
}

async function mockDay(page: Page, count: number) {
  await mockScopeContextHandshake(page)
  await mockPlannerApi(page, {
    planner: {
      timezone: 'Europe/Vienna',
      slotMinutes: 30,
      bays: BAYS,
      openings: [{ weekday: 5, isClosed: false, openTime: '07:00', closeTime: '18:00' }],
      holidays: [],
      employeesAway: [{ employeeId: 'e-9', name: 'Max Abwesend', startOn: DATE, endOn: DATE, leaveId: 'leave-1', dayPart: 'FULL' }],
      bookings: appointments(count),
      onlineRequests: [],
      unassignedOrders: [],
      unassignedTotal: 0,
    } as never,
    bays: BAYS,
    mechanics: [],
    viewMode: 'day',
  })
  // The e2e session works at `e2e-site-id`; registered last, so it wins over the empty list above.
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'e2e-site-id', name: 'Standort Nord' }] }),
  )
}

/** Width and height in points of every printed page; A4 landscape is 842 x 595. */
function pageSizes(pdf: Buffer): string[] {
  return [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)].map(
    ([, width, height]) => `${Math.round(Number(width))}x${Math.round(Number(height))}`,
  )
}

test.describe('Planner day list (AUT-4145)', () => {
  test('WHEN the day list of 5 appointments is printed THEN one A4 page shows them without the menu', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockDay(page, 5)
    await page.goto(`/workshop/planner?view=day&date=${DATE}`)

    await page.getByRole('link', { name: P.dayList.open }).click()

    const rows = page.locator('#planner-day-list tbody tr')
    await expect(rows).toHaveCount(5)
    await expect(page.getByRole('heading', { name: new RegExp(`${P.dayList.title} · Standort Nord`) })).toBeVisible()
    await expect(page.getByText('Abwesend: Max Abwesend')).toBeVisible()
    await testInfo.attach('planner-day-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('#planner-day-list')).toBeVisible()
    await expect(page.getByRole('button', { name: P.dayList.print })).toBeHidden()
    await expect(page.locator('#root')).toBeHidden()
    const pdf = await page.pdf({ preferCSSPageSize: true })
    expect(pageSizes(pdf)).toEqual(['842x595'])
    await testInfo.attach('planner-day-list-5-pdf', { body: pdf, contentType: 'application/pdf' })
    expect(errors).toEqual([])
  })

  test('WHEN 60 appointments are printed by mechanic THEN every one flows onto further A4 pages', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    // The printable width of A4 landscape at 96 dpi.
    await page.setViewportSize({ width: 1047, height: 718 })
    await mockDay(page, 60)
    await page.goto(`/workshop/planner/day-list?date=${DATE}`)
    const rows = page.locator('#planner-day-list tbody tr')
    await expect(rows).toHaveCount(60)
    await page.getByRole('button', { name: P.dayList.sortMechanic }).click()
    // 30 appointments of Anna Berger come first; her last one starts after 16:00.
    await expect(rows.nth(29)).toContainText('16:40')
    await expect(rows.nth(30)).toContainText('Ben Huber')

    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('#root')).toBeHidden()
    // Nothing is left inside a scroll box: the whole list is as tall as the document.
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollHeight - document.getElementById('planner-day-list')!.getBoundingClientRect().height))
      .toBeGreaterThanOrEqual(0)
    await testInfo.attach('planner-day-list-print-60', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    const pdf = await page.pdf({ preferCSSPageSize: true })
    const sizes = pageSizes(pdf)
    expect(sizes.length).toBeGreaterThan(1)
    expect(new Set(sizes)).toEqual(new Set(['842x595']))
    await testInfo.attach('planner-day-list-60-pdf', { body: pdf, contentType: 'application/pdf' })
    expect(errors).toEqual([])
  })
})
