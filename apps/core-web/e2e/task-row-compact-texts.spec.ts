import { test, expect } from '@playwright/test'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2449 (QA24-R4 Nr. 13): the task row shows title, status, how many parts and one total; no other counts
 * ("0 Gebühren …"), no second sum and no repeated title or "Aufgabendetails und KVA-Zeilen" once the row is open.
 */
const ORDER_ID = 'WS-TASK-ROW-COMPACT-001'
const lineItems = [
  { id: 'li-part', type: 'PART', itemNo: 'BRK-P1', description: 'Bremsbelag', qty: 1, unitPrice: 74 },
  { id: 'li-labor', type: 'LABOR', itemNo: 'BRK-001', description: 'Bremsen wechseln', qty: 1, unitPrice: 95, standardAw: 1 },
]
const COUNTS_AND_HOURS = /\d+ (Gebühr(en)?|Arbeitszeilen?)|Soll .*Std|Ist .*Std|Teile € |Arbeit € /

for (const viewport of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Task row compact texts (${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN a task has 1 part and 1 labor line THEN the row shows its part once, one total and no other counts, and the open panel repeats neither title nor total', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const workshop = new WorkshopPOM(page)
      await workshop.mockOrderDetails(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, lineItems)
      await workshop.gotoOrder(ORDER_ID)

      const row = page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'General Inspection' }).first()
      await expect(row).toBeVisible()
      await expect(row).not.toContainText(COUNTS_AND_HOURS)
      await expect(row.getByText('1 Teil', { exact: true })).toHaveCount(1)
      await expect(row.getByText(/169,00/)).toHaveCount(1)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach(`task-row-collapsed-no-counts-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      // The task table row toggles through its title button (AUT-2719), like WorkshopPOM.openTask.
      const face = row.locator('button[aria-expanded]').first()
      await face.click()
      await expect(face).toHaveAttribute('aria-expanded', 'true')
      await expect(row.getByText('Aufgabendetails und KVA-Zeilen')).toHaveCount(0)
      await expect(row.getByText('General Inspection', { exact: true })).toHaveCount(1)
      await expect(face).not.toContainText(COUNTS_AND_HOURS)
      await expect(row.getByText(/169,00/)).toHaveCount(1)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach(`task-row-expanded-no-repeats-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.filter((entry) => entry.startsWith('pageerror'))).toEqual([])
    })
  })
}
