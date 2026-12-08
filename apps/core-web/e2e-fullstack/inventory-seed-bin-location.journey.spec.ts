import { test, expect } from '@playwright/test'
import {
  E2E_FULLSTACK_BIN_NAME,
  E2E_FULLSTACK_BIN_PART_NAME,
} from '../../core-api/test/e2e-fullstack/constants.ts'
import { gotoWithReadySession } from './harness.ts'

test.describe('Full-stack inventory shows bins as storage location (AUT-1286)', () => {
  test('part stocked like the demo seed shows its bin, not the warehouse', async ({ page }, testInfo) => {
    await gotoWithReadySession(page, '/inventory')
    await page.getByRole('searchbox').or(page.getByRole('textbox').first()).fill(E2E_FULLSTACK_BIN_PART_NAME)

    const row = page.getByRole('row').filter({ hasText: E2E_FULLSTACK_BIN_PART_NAME })
    await expect(row).toBeVisible()
    await expect(row).toContainText(E2E_FULLSTACK_BIN_NAME)
    await expect(row).not.toContainText('Fullstack warehouse')
    await testInfo.attach('inventory-bin-location-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
