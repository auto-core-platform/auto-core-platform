import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { openTaskLineEditor } from './utils/workshop-line-editor'
import { trackErrors } from './utils/track-errors'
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
    const errors = trackErrors(page)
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
    // AUT-4066 / AUT-4461: the rate is asked for right away, empty and focused; labor needs one.
    const price = page.getByRole('textbox', { name: copy.taskLineEditor.newRateAria })
    await expect(price).toBeFocused()
    await expect(price).toHaveValue('')
    await expect(page.getByText(copy.taskLineEditor.addNeedsRate)).toBeVisible()
    await testInfo.attach(`aut-4066-free-text-price-focus-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await price.fill('0')
    await page.getByRole('button', { name: copy.taskLineEditor.add }).click()

    await expect.poll(() => replaceBody?.items.length).toBe(1)
    expect(replaceBody?.items[0]).toMatchObject({ type: 'LABOR', description: text, qty: 1 })
    expect(replaceBody?.items[0].catalogItemId).toBeFalsy()
    expect(replaceBody?.items[0].laborOperationId).toBeFalsy()
    const row = page.locator('[data-testid^="task-details-"]').getByRole('row').filter({ hasText: text })
    await expect(row.getByText(copy.taskLineEditor.freeText)).toBeVisible()
    await expect(row.getByText(copy.taskLineEditor.noPrice)).toBeVisible()
    await row.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2466-free-text-added-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // Side widgets without a mocked backend answer 502; they are not part of this flow.
    expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
  })
}

test('WHEN a part is priced under its purchase price THEN its row says so without the price (375px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const order = {
    ...baseOrder,
    tasks: baseOrder.tasks.map((task) => ({
      ...task,
      lineItems: [
        { id: 'line-cheap', type: 'PART', itemNo: 'OF-1025', description: 'Ölfilter', qty: 1, unitPrice: 1, belowCost: true, catalogItemId: 'cat-1' },
      ],
    })),
  }
  await openTaskLineEditor(page, order, { width: 375, height: 812, lang: 'de', taskTitle: 'Ölwechsel und Inspektion', getOrder: () => order })

  const hint = page.getByText(deWorkshop.taskLineEditor.belowCost)
  await hint.scrollIntoViewIfNeeded()
  await expect(hint).toBeVisible()
  await testInfo.attach('aut-4066-below-cost-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
})
