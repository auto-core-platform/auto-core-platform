import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2535: the estimates list opens on all statuses, newest first; several status chips are an OR in the URL. */
const row = (n: number, status: string, sentAt: string | null, createdAt: string) => ({
  version_id: `ver-${n}`,
  estimate_number: `KV-2026-000${n}`,
  version: 1,
  status,
  order_id: `order-${n}`,
  order_number: `WO-2026-000${n}`,
  customer_id: 'cust-1',
  customer_name: 'Muster Karosserie GmbH',
  vehicle_plate: 'W-123AB',
  sent_at: sentAt,
  created_at: createdAt,
  valid_until: null,
  decided_at: null,
  total_gross: '1234.50',
})

/** A draft has no sent date; the server sorts by creation time, newest first (the newest draft comes first). */
const ROWS = [
  row(4, 'DRAFT', null, '2026-10-04T08:00:00.000Z'),
  row(3, 'APPROVED', '2026-10-03T08:00:00.000Z', '2026-10-02T08:00:00.000Z'),
  row(2, 'SENT', '2026-10-02T08:00:00.000Z', '2026-10-01T12:00:00.000Z'),
  row(1, 'DECLINED', '2026-10-01T08:00:00.000Z', '2026-10-01T07:00:00.000Z'),
]

/** Stands in for the server: a comma list of statuses keeps a row that has any of them. */
const filterRows = (rows: typeof ROWS, params: URLSearchParams) => {
  const wanted = params.get('status')?.split(',') ?? []
  const matching = wanted.length === 0 ? rows : rows.filter((candidate) => wanted.includes(candidate.status))
  return [...matching].sort((left, right) => right.created_at.localeCompare(left.created_at))
}

async function openList(page: Page, url = '/workshop/estimates') {
  const requests = await mockCursorList(page, { path: '/api/workshop/estimates', rows: ROWS, filterRows })
  await new AutoCorePage(page, '').navigate(url)
  return requests
}

const numbers = (page: Page) => page.locator('[data-table-row="true"]')

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Estimates status filter at ${viewport.width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
    })

    test('opens without a status: all estimates, a newer draft without sent date first', async ({ page }, testInfo) => {
      const requests = await openList(page)

      await expect(numbers(page)).toHaveCount(4)
      await expect(numbers(page).first()).toContainText('KV-2026-0004')
      await expect(numbers(page).last()).toContainText('KV-2026-0001')
      expect(requests.list[0]!.searchParams.has('status')).toBe(false)
      expect(requests.list[0]!.searchParams.has('sortField')).toBe(false)
      await expect(page.getByTestId('estimate-status-chip-ALL')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('estimate-status-chip-SENT')).toHaveAttribute('aria-pressed', 'false')
      await expectNoPageScroll(page)
      await testInfo.attach(`estimates-default-all-newest-first-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('Gesendet and Freigegeben together show both statuses, never an empty list (OR)', async ({ page }, testInfo) => {
      const requests = await openList(page)
      await expect(numbers(page)).toHaveCount(4)

      await page.getByTestId('estimate-status-chip-SENT').click()
      await page.getByTestId('estimate-status-chip-APPROVED').click()

      await expect(numbers(page)).toHaveCount(2)
      await expect(numbers(page).first()).toContainText('KV-2026-0003')
      await expect(numbers(page).last()).toContainText('KV-2026-0002')
      await expect.poll(() => requests.list.at(-1)?.searchParams.get('status')).toBe('SENT,APPROVED')
      await expect(page.getByTestId('estimate-status-chip-SENT')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('estimate-status-chip-APPROVED')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('estimate-status-chip-ALL')).toHaveAttribute('aria-pressed', 'false')
      await expectNoPageScroll(page)
      await page.mouse.move(0, 0)
      await testInfo.attach(`estimates-two-statuses-or-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('the multiple choice is visible and announced, and Alle clears it', async ({ page }, testInfo) => {
      await openList(page)
      await page.getByTestId('estimate-status-chip-SENT').click()
      await page.getByTestId('estimate-status-chip-DRAFT').click()

      const group = page.getByRole('group', { name: 'Status (Mehrfachauswahl)' })
      await expect(group).toBeVisible()
      await expect(group.getByRole('button', { pressed: true })).toHaveCount(2)
      await expect(page.getByTestId('estimate-status-chip-SENT').locator('svg')).toBeVisible()
      await expect(page.getByTestId('estimate-status-chip-DRAFT').locator('svg')).toBeVisible()
      await expect(page.getByTestId('estimate-status-chip-APPROVED').locator('svg')).toHaveCount(0)
      await page.mouse.move(0, 0)
      await testInfo.attach(`estimates-multiselect-visible-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByTestId('estimate-status-chip-ALL').click()
      await expect(numbers(page)).toHaveCount(4)
      await expect(page).not.toHaveURL(/status=/)
    })

    test('the filter stays in the URL after a reload', async ({ page }, testInfo) => {
      const requests = await openList(page)
      await page.getByTestId('estimate-status-chip-SENT').click()
      await page.getByTestId('estimate-status-chip-APPROVED').click()
      await expect(page).toHaveURL(/status=SENT%2CAPPROVED|status=SENT,APPROVED/)

      await page.reload()

      await expect(numbers(page)).toHaveCount(2)
      await expect(page.getByTestId('estimate-status-chip-SENT')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('estimate-status-chip-APPROVED')).toHaveAttribute('aria-pressed', 'true')
      expect(requests.list.at(-1)!.searchParams.get('status')).toBe('SENT,APPROVED')
      await page.mouse.move(0, 0)
      await testInfo.attach(`estimates-filter-after-reload-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
