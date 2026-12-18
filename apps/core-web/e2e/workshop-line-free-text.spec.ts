import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { openTaskLineEditor } from './utils/workshop-line-editor'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const baseOrder = createMockWorkshopOrder({
  id: 'wo-aut-2466',
  order_number: 'WO-2026-2466',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'TASK-2466',
      title: 'Ölwechsel und Inspektion',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [],
      mechanicNotes: '',
    },
  ],
})

const cases = [
  { lang: 'de', copy: deWorkshop, text: 'Ölwechsel', option: '„Ölwechsel“ als Arbeit hinzufügen', width: 375 },
  { lang: 'en', copy: enWorkshop, text: 'Oil change', option: 'Add “Oil change” as labor', width: 375 },
  { lang: 'de', copy: deWorkshop, text: 'Ölwechsel', option: '„Ölwechsel“ als Arbeit hinzufügen', width: 1280 },
] as const

for (const { lang, copy, text, option, width } of cases) {
  test(`WHEN the line search has no match THEN the typed text is added as free-text labor without stock link (${lang}, ${width}px)`, { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    let replaceBody: { items: Array<Record<string, unknown>> } | null = null
    let order = baseOrder
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${baseOrder.id}/tasks/TASK-2466/line-items`),
      async (route) => {
        replaceBody = route.request().postDataJSON()
        order = {
          ...baseOrder,
          tasks: baseOrder.tasks.map((task) => ({
            ...task,
            lineItems: (replaceBody?.items ?? []).map((item, index) => ({ id: `line-free-${index}`, catalogItemId: null, ...item })),
          })),
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
      },
    )
    await openTaskLineEditor(page, baseOrder, {
      width,
      height: 812,
      lang,
      taskTitle: 'Ölwechsel und Inspektion',
      getOrder: () => order,
    })

    await page.getByPlaceholder(copy.taskLineEditor.searchPlaceholder).fill(text)
    await expect(page.getByText(copy.taskLineEditor.noResults)).toBeVisible()
    await expect(page.getByRole('option', { name: option })).toBeVisible()
    await expect(page.getByText(copy.taskLineEditor.freeTextGroup)).toBeVisible()
    await expect(page.getByRole('option', { name: option })).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`aut-2466-free-text-options-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('option', { name: option }).click()
    await page.getByRole('button', { name: copy.taskLineEditor.add }).click()

    await expect.poll(() => replaceBody?.items.length).toBe(1)
    expect(replaceBody?.items[0]).toMatchObject({ type: 'LABOR', description: text, qty: 1 })
    expect(replaceBody?.items[0].catalogItemId).toBeFalsy()
    expect(replaceBody?.items[0].laborOperationId).toBeFalsy()
    const row = page.locator('[data-testid^="task-details-"]').getByRole('row').filter({ hasText: text })
    await expect(row.getByText(copy.taskLineEditor.freeText)).toBeVisible()
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2466-free-text-added-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
