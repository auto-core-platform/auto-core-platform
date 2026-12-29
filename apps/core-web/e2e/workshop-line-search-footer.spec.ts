import { test, expect } from '@playwright/test'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { openTaskLineEditor } from './utils/workshop-line-editor'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const order = createMockWorkshopOrder({
  id: 'wo-aut-2465',
  order_number: 'WO-2026-2465',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'TASK-2465',
      title: 'Bremsen prüfen',
      done: false,
      status: 'NOT_STARTED',
      lineItems: [],
      mechanicNotes: '',
    },
  ],
})

const viewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 375, height: 812 },
] as const

for (const { width, height } of viewports) {
  test(`WHEN the line search is near the bottom and the user types THEN field and suggestions stay above the sticky totals (${width}x${height})`, async ({ page }, testInfo) => {
    const copy = deWorkshop.taskLineEditor
    await openTaskLineEditor(page, order, { width, height, lang: 'de', taskTitle: 'Bremsen prüfen' })
    const search = page.getByRole('combobox', { name: copy.searchPlaceholder })
    // Put the search field at the very bottom of the scroll area, where the footer overlaps it.
    await search.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await search.fill('Brems')

    const option = page.getByRole('option', { name: '„Brems“ als Arbeit hinzufügen' })
    await expect(option).toBeVisible()
    const totals = page.getByTestId('document-totals')
    await expect(totals).toBeVisible()
    await expect
      .poll(async () => {
        const footer = await totals.boundingBox()
        const list = await page.getByRole('listbox').boundingBox()
        const field = await search.boundingBox()
        if (!footer || !list || !field) return false
        return field.y + field.height <= footer.y + 1 && list.y + list.height <= footer.y + 1
      })
      .toBe(true)
    await expect(option).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`aut-2465-line-search-above-footer-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Scenario 4 and anti-criterion: picking a suggestion stages the line; quantity and Add are not under the footer.
    await option.click()
    const qty = page.getByLabel(copy.newHoursAria)
    const add = page.getByRole('button', { name: copy.add })
    await expect(qty).toBeEnabled()
    await qty.scrollIntoViewIfNeeded()
    await add.scrollIntoViewIfNeeded()
    const footer = await totals.boundingBox()
    for (const control of [search, qty, add]) {
      const box = await control.boundingBox()
      expect(box && footer && box.y + box.height <= footer.y + 1).toBe(true)
    }
    await expect(totals).toBeVisible()
    await testInfo.attach(`aut-2465-line-suggestion-staged-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
