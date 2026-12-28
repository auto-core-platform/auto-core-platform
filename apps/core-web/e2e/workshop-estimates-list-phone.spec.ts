import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eCappedCountBody, e2eCursorPageBody, mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-795 + AUT-959: the estimates list works at 375px in ADR-0035 infinite mode and keeps legacy Load more on ineligible sorts. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const estimate = (n: number, overrides: Record<string, unknown> = {}) => ({
  version_id: `ver-${n}`,
  estimate_number: `KV-2026-000${n}`,
  version: 1,
  status: 'SENT',
  order_id: `order-${n}`,
  order_number: `WO-2026-000${n}`,
  customer_id: 'cust-1',
  customer_name: 'Muster Karosserie GmbH',
  vehicle_plate: 'W-123AB',
  sent_at: '2026-10-01T08:00:00.000Z',
  valid_until: '2026-10-15T08:00:00.000Z',
  decided_at: null,
  total_gross: '1234.50',
  ...overrides,
})

test.describe('Estimates list on a phone (AUT-795)', () => {
  test('shows rows, filters by status and loads more on an ineligible sort at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const requests: URL[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
      const url = new URL(route.request().url())
      requests.push(url)
      const cursor = url.searchParams.get('cursor')
      if (url.searchParams.get('status') === 'APPROVED') {
        return route.fulfill(json({ data: [estimate(9, { status: 'APPROVED' })], meta: { page_size: 25, next_cursor: null } }))
      }
      return route.fulfill(
        json(
          cursor
            ? { data: [estimate(2)], meta: { page_size: 25, next_cursor: null } }
            : { data: [estimate(1)], meta: { page_size: 25, next_cursor: 'cursor-2' } },
        ),
      )
    })
    await new AutoCorePage(page, '').navigate('/workshop/estimates?sortField=estimate_number&sortDirection=asc')

    const rows = page.locator('[data-table-row="true"]')
    await expect(rows).toHaveCount(1)
    expect(requests[0]!.searchParams.get('status')).toBeNull()
    await expect(rows.first()).toContainText('KV-2026-0001')
    await expect(rows.first()).toContainText('Muster Karosserie')
    await expectNoPageScroll(page)

    await page.getByRole('button', { name: 'Weitere laden' }).click()
    await expect(rows).toHaveCount(2)
    expect(requests.at(-1)!.searchParams.get('cursor')).toBe('cursor-2')
    await expect(page.getByRole('button', { name: 'Weitere laden' })).toHaveCount(0)

    await page.getByTestId('estimate-status-chip-APPROVED').click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('KV-2026-0009')
    await expectNoPageScroll(page)
  })

  test('the filter bar stays compact and inside the screen, and a row opens the work order', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/capped-count'), (route) =>
      route.fulfill(json(e2eCappedCountBody(1))),
    )
    const requests: URL[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
      requests.push(new URL(route.request().url()))
      return route.fulfill(json(e2eCursorPageBody([estimate(1, { version: 2 })], { limit: 50 })))
    })
    await new AutoCorePage(page, '').navigate('/workshop/estimates')

    await test.step('Scenario 2: toolbar stays compact without stacking all filters at 375px', async () => {
      const toggle = page.getByTestId('estimate-filters-toggle')
      await expect(toggle).toBeVisible()
      expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expect(page.getByTestId('estimate-sent-from')).toBeHidden()
      // First estimate row stays reachable in the initial mobile viewport.
      const firstRowBox = (await page.locator('[data-table-row="true"]').first().boundingBox())!
      expect(firstRowBox.y + firstRowBox.height).toBeLessThanOrEqual(812)
      await expectNoPageScroll(page)
    })

    await test.step('Scenario 1: all status chips including Alle are fully visible, >=44px, and usable', async () => {
      for (const chip of ['ALL', 'SENT', 'APPROVED', 'DECLINED', 'EXPIRED', 'DRAFT']) {
        const button = page.getByTestId(`estimate-status-chip-${chip}`)
        await expect(button).toBeVisible()
        const box = (await button.boundingBox())!
        expect(box.x, `${chip} left edge`).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, `${chip} right edge`).toBeLessThanOrEqual(375)
        expect(box.height, `${chip} touch target`).toBeGreaterThanOrEqual(44)
      }

      await page.getByTestId('estimate-status-chip-ALL').click()
      await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBeNull()
      await expectNoPageScroll(page)
    })

    await test.step('filter bar expands inside the screen and a row opens the work order', async () => {
      const filters = page.getByTestId('estimate-list-filters')
      await expect(filters).toBeVisible()
      const toggle = page.getByTestId('estimate-filters-toggle')
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('estimate-sent-from')).toBeHidden()
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')

      for (const control of [
        page.getByRole('combobox', { name: 'Kunde' }),
        page.getByTestId('estimate-sent-from'),
        page.getByTestId('estimate-sent-to'),
        page.getByRole('checkbox', { name: 'Ältere Versionen anzeigen' }),
      ]) {
        const box = (await control.boundingBox())!
        expect(box.x, 'left edge').toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(375)
      }
      await expectNoPageScroll(page)

      // The card also carries phone and follow-up controls, so click the number, which is never a control.
      await page.locator('[data-table-row="true"]').first().getByText('KV-2026-0001').click()
      await expect(page).toHaveURL(/\/workshop\/orders\/order-1#estimate-version-2$/)
    })
  })

  test('Scenario 6: EN copy fits at 375px and desktop expands filter bar on click', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/capped-count'), (route) =>
      route.fulfill(json(e2eCappedCountBody(1))),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) =>
      route.fulfill(json(e2eCursorPageBody([estimate(1)], { limit: 50 }))),
    )

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, '').navigate('/workshop/estimates')
    await expect(page.getByTestId('estimate-status-chip-ALL')).toHaveText('All')
    await expect(page.getByTestId('estimate-filters-toggle')).toBeVisible()
    await expectNoPageScroll(page)

    await page.setViewportSize({ width: 1440, height: 900 })
    const toggle = page.getByTestId('estimate-filters-toggle')
    await expect(toggle).toBeVisible()
    await expect(page.getByTestId('estimate-sent-from')).toBeHidden()
    await toggle.click()
    await expect(page.getByTestId('estimate-sent-from')).toBeVisible()
    await expect(page.getByTestId('estimate-sent-to')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Show older versions' })).toBeVisible()
  })

  test('infinite next block, no load more', async ({ page }, testInfo) => {
    const rows = Array.from({ length: 60 }, (_, index) =>
      estimate(index + 1, {
        version_id: `ver-inf-${index + 1}`,
        estimate_number: `KV-2026-${String(1000 + index)}`,
        order_id: `order-inf-${index + 1}`,
        order_number: `WO-2026-${String(1000 + index)}`,
      }),
    )
    const requests = await mockCursorList(page, { path: '/api/workshop/estimates', rows })

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      const startedAt = requests.list.length
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await new AutoCorePage(page, 'Kostenvoranschläge').navigate('/workshop/estimates')

      const row =
        viewport.width < 768
          ? page.locator('li[data-table-row="true"]')
          : page.locator('tr[data-table-row="true"]')
      await expect(row.first()).toBeVisible()
      await expect(page.getByTestId('data-table-count')).toHaveText('60 Treffer')

      const thisVisit = () => requests.list.slice(startedAt)
      const firstBlock = thisVisit().find((url) => !url.searchParams.has('cursor'))
      expect(Object.fromEntries(firstBlock?.searchParams ?? [])).toMatchObject({
        pagination: 'cursor',
        limit: '50',
      })
      expect(firstBlock?.searchParams.has('page')).toBe(false)
      expect(firstBlock?.searchParams.has('pageSize')).toBe(false)
      await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toHaveCount(0)

      await expect(async () => {
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight)
          const scroller = document.querySelector('table')?.parentElement
          if (scroller) scroller.scrollTop = scroller.scrollHeight
        })
        expect(thisVisit().some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true)
      }).toPass()
      await expect(page.getByTestId('data-table-announcement')).toHaveText(
        deCommon.dataTable.infinite.endReached_other.replace('{{count}}', '60'),
      )
      await expect(page.getByRole('button', { name: deCommon.dataTable.infinite.loadMore })).toHaveCount(0)
      await expectNoPageScroll(page)
      const shot = await page.screenshot()
      if (viewport.width === 1280) {
        await testInfo.attach('estimates-infinite-next-block-de-1280', { body: shot, contentType: 'image/png' })
      } else {
        await testInfo.attach('estimates-infinite-next-block-de-375', { body: shot, contentType: 'image/png' })
      }
    }
  })

  test('discard and copy dialogs of a draft fit at 375px (AUT-3893)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/capped-count'), (route) =>
      route.fulfill(json(e2eCappedCountBody(1))),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) =>
      route.fulfill(json(e2eCursorPageBody([estimate(1, { status: 'DRAFT', sent_at: null })], { limit: 50 }))),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/ver-1/discard'), (route) =>
      route.fulfill(json({ orderCancellable: true, orderNumber: 'WO-2026-0001' })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, page_size: 25 } })),
    )
    const app = new AutoCorePage(page, '')

    const openDialog = async (action: string, title: string, buttonName: string) => {
      await app.navigate(`/workshop/estimates?action=${action}&version=ver-1&number=KV-2026-0001`)
      const dialog = page.getByRole('dialog', { name: title })
      await expect(dialog).toBeVisible()
      const button = dialog.getByRole('button', { name: buttonName, exact: true })
      await expect.poll(async () => (await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
    }

    await openDialog('estimate.discard', 'KV-2026-0001 verwerfen?', 'Entwurf verwerfen')
    await testInfo.attach('estimate-discard-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await openDialog('estimate.copy', 'KV-2026-0001 kopieren', 'Kopieren')
    await testInfo.attach('estimate-copy-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
