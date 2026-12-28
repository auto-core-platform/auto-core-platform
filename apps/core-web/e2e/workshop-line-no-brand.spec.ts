import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

// AUT-2628: parts without a brand never show "N/A · "; a leading "N/A · " on saved lines is hidden.
const tle = deWorkshop.taskLineEditor
const TASK_TITLE = 'Bremsen prüfen'
const part = (id: string, sku: string, brand: string | null, description: string) => ({
  id,
  catalogItemId: id,
  supplierPartNumber: sku,
  oemNumber: null,
  description,
  brand,
  quantityOnHand: 4,
  binLocation: null,
  costPrice: 3,
  retailPrice: 9,
})
const searchResult = {
  labor: [],
  parts: [part('cat-nb', 'NB-100', null, 'Dichtung'), part('cat-zf', 'ZF-200', 'ZF', 'Filter')],
  meta: { laborCount: 0, partCount: 2, limit: 20 },
}

async function openTask(page: Page, order: ReturnType<typeof createMockWorkshopOrder>, width: number, onReplace?: (body: { items: Array<Record<string, unknown>> }) => void) {
  let current = order
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(searchResult) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/tasks/TASK-2628/line-items`), async (route) => {
    const body = route.request().postDataJSON()
    onReplace?.(body)
    current = {
      ...order,
      tasks: order.tasks.map((task) => ({
        ...task,
        lineItems: body.items.map((item: Record<string, unknown>, index: number) => ({ id: `line-${index}`, ...item })),
      })),
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
  })
  await page.setViewportSize({ width, height: 812 })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await new AutoCorePage(page, order.order_number).navigate(`/workshop/orders/${order.id}`)
  await page.locator('[data-workshop-task-row]').filter({ hasText: TASK_TITLE }).locator('button[aria-expanded]').first().click()
}

const orderWith = (lineItems: unknown[]) =>
  createMockWorkshopOrder({
    id: 'wo-aut-2628',
    order_number: 'WO-2026-2628',
    status: 'IN_PROGRESS',
    tasks: [{ id: 'TASK-2628', title: TASK_TITLE, done: false, status: 'NOT_STARTED', lineItems, mechanicNotes: '' }],
  } as Parameters<typeof createMockWorkshopOrder>[0])

for (const width of [375, 1280]) {
  test(`WHEN a part without brand is searched and staged THEN only the description shows, a part with brand keeps "Marke · Beschreibung" (de, ${width}px)`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    let replaced: { items: Array<Record<string, unknown>> } | null = null
    await openTask(page, orderWith([]), width, (body) => {
      replaced = body
    })

    await page.getByRole('combobox', { name: tle.searchPlaceholder }).fill('NB')
    const noBrand = page.getByRole('option').filter({ hasText: 'NB-100' })
    await expect(noBrand).toBeVisible()
    await expect(noBrand).toContainText('Dichtung')
    await expect(page.getByRole('option').filter({ hasText: 'ZF-200' })).toContainText('ZF · Filter')
    await expect(page.getByRole('option').filter({ hasText: 'N/A' })).toHaveCount(0)
    await noBrand.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach(`aut-2628-search-no-brand-and-brand-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await noBrand.click()
    await page.getByRole('button', { name: tle.add }).click()
    await expect.poll(() => replaced?.items.length).toBe(1)
    expect(replaced?.items[0]).toMatchObject({ itemNo: 'NB-100', description: 'Dichtung' })
    const row = page.locator('[data-testid^="task-details-"]').getByRole('row').filter({ hasText: 'NB-100' })
    await expect(row).toContainText('Dichtung')
    await expect(row).not.toContainText('N/A')
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2628-line-no-brand-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test(`WHEN an existing line starts with "N/A · " THEN the prefix is hidden, "N/A" mid-text and the brand stay (de, ${width}px)`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const line = (id: string, itemNo: string, description: string) => ({ id, type: 'PART', itemNo, description, qty: 1, unitPrice: 5, catalogItemId: 'cat-x' })
    await openTask(
      page,
      orderWith([line('l1', 'LEG-1', 'N/A · Dichtung'), line('l2', 'LEG-2', 'Filter N/A · vorn'), line('l3', 'LEG-3', 'ZF · Bremse')]),
      width,
    )
    const rows = page.locator('[data-testid^="task-details-"]').getByRole('row')
    await expect(rows.filter({ hasText: 'LEG-1' })).toContainText('Dichtung')
    await expect(rows.filter({ hasText: 'LEG-1' })).not.toContainText('N/A')
    await expect(rows.filter({ hasText: 'LEG-2' })).toContainText('Filter N/A · vorn')
    await expect(rows.filter({ hasText: 'LEG-3' })).toContainText('ZF · Bremse')
    await rows.filter({ hasText: 'LEG-1' }).scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2628-legacy-prefix-hidden-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
