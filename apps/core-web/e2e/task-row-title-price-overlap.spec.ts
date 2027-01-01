import { test, expect, type Locator, type Page } from './fixtures/test'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { settledBoxes } from './utils/settled-boxes'

/**
 * AUT-2527 (QA24-R6): in the task list of a work order the title never overlaps the price, the price stays whole
 * and the page does not scroll sideways at 375, 390, 768, 1280 and 1440 px.
 * AUT-4828: the task name keeps 240 px on tablets (820 and 1024 px, side bar open and closed) and at 1440 px, and
 * wraps at words.
 */
const ORDER_ID = 'WS-TASK-TITLE-PRICE-001'
const LONG_TITLE =
  'Hauptuntersuchung-Bremsanlagenüberprüfungsprotokollierung-Vorderachse-Hinterachse-Zusatzarbeiten-Sonderprüfung'
const LINE_ITEMS = [
  { id: 'li-part', type: 'PART', itemNo: 'BRK-P1', description: 'Bremsbelag', qty: 1, unitPrice: 12000 },
  { id: 'li-labor', type: 'LABOR', itemNo: 'BRK-001', description: 'Bremsen wechseln', qty: 1, unitPrice: 345.67, standardAw: 1 },
]
const BIG_AMOUNT = /12\.345,67/
const MIN_NAME_WIDTH = 240
const MAX_ROW_HEIGHT = 160

/** Opens the order with one task per entry; each entry overrides fields of the default task. */
async function openOrder(page: Page, tasks: Record<string, unknown>[]) {
  const workshop = new WorkshopPOM(page)
  await workshop.mockOrderDetails(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, LINE_ITEMS)
  const payload = workshop.orderPayload(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, LINE_ITEMS)
  const body = { ...payload, tasks: tasks.map((task) => ({ ...payload.tasks[0], ...task })) }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
  await workshop.gotoOrder(ORDER_ID)
  const row = page.locator('[data-workshop-task-row="true"]').first()
  await expect(row).toBeVisible()
  await row.scrollIntoViewIfNeeded()
  return row
}

const taskRow = (page: Page, taskId: string) => page.locator(`[data-workshop-task-id="${taskId}"]`)
const nameCell = (page: Page, taskId: string) => taskRow(page, taskId).locator('td').first()

/** Words of the title that are split over two lines. */
const brokenWords = (title: Locator) =>
  title.evaluate((node) => {
    const text = node.firstChild as Text
    return [...text.data.matchAll(/\S+/g)]
      .filter((word) => {
        const range = document.createRange()
        range.setStart(text, word.index)
        range.setEnd(text, word.index + word[0].length)
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1
      })
      .map((word) => word[0])
  })

/** `data-state` changes at once, but the width is animated: wait for the final width of side bar and list. */
async function sidebarSettled(page: Page, state: 'expanded' | 'collapsed') {
  await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute('data-state', state)
  const gap = page.locator('[data-slot="sidebar-gap"]')
  const gapWidth = async () => Math.round((await gap.boundingBox())?.width ?? -1)
  // The icon rail is 48 px wide, 60 px on touch screens.
  if (state === 'expanded') await expect.poll(gapWidth).toBeGreaterThanOrEqual(256)
  else await expect.poll(gapWidth).toBeLessThanOrEqual(64)
  await settledBoxes(page, { gap, list: page.getByTestId('line-group-table') })
}

async function expectReadableNames(page: Page, taskIds: string[]) {
  for (const taskId of taskIds) {
    const title = nameCell(page, taskId).locator('button[data-row-toggle] span.break-words')
    const summary = taskRow(page, taskId).locator('tr').first()
    await expect
      .poll(async () => Math.round((await nameCell(page, taskId).boundingBox())?.width ?? 0), { message: `width of the name of ${taskId}` })
      .toBeGreaterThanOrEqual(MIN_NAME_WIDTH)
    await expect.poll(() => brokenWords(title), { message: `broken words of ${taskId}` }).toEqual([])
    await expect
      .poll(async () => Math.round((await summary.boundingBox())?.height ?? Infinity), { message: `row height of ${taskId}` })
      .toBeLessThanOrEqual(MAX_ROW_HEIGHT)
  }
  await expectNoPageScroll(page)
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 900 },
  { width: 1440, height: 900 },
]) {
  test.describe(`Task row title and price (${viewport.width}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN a long title and a large amount are loaded THEN title and price do not overlap, the price is whole and the page does not scroll sideways', async ({ page }, testInfo) => {
      const row = await openOrder(page, [{ title: LONG_TITLE }])
      const title = row.getByText(LONG_TITLE, { exact: true })
      const price = row.getByTestId('task-net-TASK-1')
      await expect(title).toBeVisible()
      await expect(price).toHaveText(BIG_AMOUNT)

      const { title: titleBox, price: priceBox } = await settledBoxes(page, { title, price })
      expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(priceBox.x + 0.5)
      // The price is one line: the whole amount is visible.
      expect(priceBox.height).toBeLessThan(30)
      expect(priceBox.x + priceBox.width).toBeLessThanOrEqual(viewport.width)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      if (viewport.width === 1440) {
        // The side bar is open here, so the list is only just wide enough for the table.
        await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute('data-state', 'expanded')
        await expect(page.getByTestId('line-group-table').locator('thead')).toHaveCSS('display', 'table-header-group')
        await expect
          .poll(async () => Math.round((await nameCell(page, 'TASK-1').boundingBox())?.width ?? 0))
          .toBeGreaterThanOrEqual(MIN_NAME_WIDTH)
      }
      await testInfo.attach(`task-row-long-title-price-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

for (const { width, height, first, last } of [
  // `last` is the default at this width. The test starts with the other state, so that both are measured.
  { width: 820, height: 1180, first: 'expanded', last: 'collapsed' },
  { width: 1024, height: 768, first: 'collapsed', last: 'expanded' },
] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`Task names on a tablet (${width}px, ${theme})`, () => {
      test.use({ viewport: { width, height } })

      test(`WHEN a tablet of ${width} px shows a long task name and a running task (${theme}) THEN the names keep 240 px and wrap at words`, async ({ page }, testInfo) => {
        await page.emulateMedia({ colorScheme: theme })
        await page.addInitScript((collapsed) => window.localStorage.setItem('acp:sidebar-collapsed', collapsed), String(first === 'collapsed'))
        await openOrder(page, [
          { title: 'Bremsscheiben und Bremsbeläge vorne und hinten erneuern, Bremsflüssigkeit wechseln' },
          {
            id: 'TASK-2',
            title: 'Diagnose',
            lineItems: [],
            // Started 75 minutes before the test runs.
            runningStartedAt: [new Date(Date.now() - 75 * 60_000).toISOString()],
          },
        ])
        await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0)
        await expect(page.getByTestId('task-clocked-TASK-2')).toBeVisible()

        await sidebarSettled(page, first)
        await expectReadableNames(page, ['TASK-1', 'TASK-2'])

        await page.locator('[data-sidebar="trigger"]').first().click()
        await sidebarSettled(page, last)
        await expectReadableNames(page, ['TASK-1', 'TASK-2'])

        // The open task also shows the pencil beside its name.
        const row = taskRow(page, 'TASK-1')
        await row.locator('button[data-row-toggle]').click()
        const details = page.getByTestId('task-details-TASK-1')
        await expect(details).toBeVisible()
        await settledBoxes(page, { name: nameCell(page, 'TASK-1'), details })
        await expectReadableNames(page, ['TASK-1', 'TASK-2'])

        await row.evaluate((node) => node.scrollIntoView({ block: 'start', behavior: 'instant' }))
        await expect(row.locator('button[data-row-toggle]')).toBeInViewport()
        await testInfo.attach(`task-name-running-${theme}-de-${width}`, {
          body: await page.screenshot({ animations: 'disabled' }),
          contentType: 'image/png',
        })
      })
    })
  }
}
