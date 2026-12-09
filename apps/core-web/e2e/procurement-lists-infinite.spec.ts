import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-961: purchase orders and suppliers scroll in ADR-0035 infinite blocks and keep offset pages on other sorts. */
const ROW_COUNT = 60

const LISTS = [
  {
    name: 'purchase-orders',
    title: 'Bestellungen',
    path: '/purchase-orders',
    api: '/api/purchase-orders',
    offsetSort: 'vendor',
    rows: () =>
      Array.from({ length: ROW_COUNT }, (_, index) =>
        createMockPurchaseOrder({
          id: `po-inf-${index + 1}`,
          order_number: `PO-2026-${String(1000 + index)}`,
          status: 'SENT',
        }),
      ),
  },
  {
    name: 'vendors',
    title: 'Lieferanten',
    path: '/vendors',
    api: '/api/vendors',
    offsetSort: 'email',
    rows: () =>
      Array.from({ length: ROW_COUNT }, (_, index) =>
        createMockVendor({
          id: `vendor-inf-${index + 1}`,
          name: `Lieferant ${String(1000 + index)}`,
          email: `lieferant-${index + 1}@example.test`,
          account_number: `K-${1000 + index}`,
        }),
      ),
  },
] as const

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const list of LISTS) {
  test.describe(`${list.title} infinite list (AUT-961)`, () => {
    test('infinite next block', async ({ page }, testInfo) => {
      const requests = await mockCursorList(page, { path: list.api, rows: [...list.rows()] })

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        const startedAt = requests.list.length
        await page.setViewportSize(viewport)
        await new AutoCorePage(page, list.title).navigate(list.path)

        await expect(rowLocator(page, viewport.width).first()).toBeVisible()
        await expect(page.getByTestId('data-table-count')).toHaveText(`${ROW_COUNT} Treffer`)

        const thisVisit = () => requests.list.slice(startedAt)
        const firstBlock = thisVisit().find((url) => !url.searchParams.has('cursor'))
        expect(Object.fromEntries(firstBlock?.searchParams ?? [])).toMatchObject({ pagination: 'cursor', limit: '50' })
        expect(firstBlock?.searchParams.has('page')).toBe(false)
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
          deCommon.dataTable.infinite.endReached_other.replace('{{count}}', String(ROW_COUNT)),
        )
        await expect(page.getByRole('button', { name: deCommon.dataTable.infinite.loadMore })).toHaveCount(0)
        await expectNoPageScroll(page)
        await attach(testInfo, `${list.name}-infinite-next-block-de-${viewport.width}`, page)
      }
    })

    test('a sort without a cursor keeps offset pages', async ({ page }, testInfo) => {
      const requests = await mockCursorList(page, { path: list.api, rows: [...list.rows()] })
      await page.setViewportSize({ width: 1280, height: 800 })
      await new AutoCorePage(page, list.title).navigate(`${list.path}?sortField=${list.offsetSort}&sortDirection=asc`)

      await expect(rowLocator(page, 1280).first()).toBeVisible()
      expect(requests.list.length).toBeGreaterThan(0)
      for (const url of requests.list) {
        expect(url.searchParams.has('pagination')).toBe(false)
        expect(url.searchParams.get('page')).toBe('1')
      }
      // The list itself reads no count in offset mode; the purchase order status chips (AUT-1566) read one each.
      await expect.poll(() => requests.count.length).toBe(list.name === 'purchase-orders' ? 4 : 0)
      await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toBeVisible()
      await attach(testInfo, `${list.name}-offset-sort-unchanged-de-1280`, page)
    })

    test('shows the empty state at 375px', async ({ page }, testInfo) => {
      await mockCursorList(page, { path: list.api, rows: [] })
      await page.setViewportSize({ width: 375, height: 812 })
      await new AutoCorePage(page, list.title).navigate(list.path)

      await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
      await expect(rowLocator(page, 375)).toHaveCount(0)
      await expectNoPageScroll(page)
      await attach(testInfo, `${list.name}-empty-de-375`, page)
    })
  })
}
