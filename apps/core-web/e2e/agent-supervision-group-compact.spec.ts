import { test, expect } from '@playwright/test'
import { ORDER_ID, agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2223: lines of one order group show the order context once, name each line in the title and stay compact on a phone. */
const ORDER = { order_number: 'WO-2026-0001', customer_id: 'cust-1', vehicle_id: 'veh-1' }
const line = (id: string, description: string, type: 'LABOR' | 'PART', cents: number, quantity = 1) =>
  agentProposal(id, { order: ORDER, payload: { line_item: { description, type, quantity, unit_price_cents: cents } } })

const PART = line('22222222-2222-4222-8222-222222222222', 'Bremsscheiben vorne', 'PART', 17980)
const LABOR = line('11111111-1111-4111-8111-111111111111', 'Bremsscheiben wechseln', 'LABOR', 19350)
const FEE = line('44444444-4444-4444-8444-444444444444', 'Entsorgung Altteile', 'LABOR', 1500)
const LINES = [PART, LABOR, FEE]
const group = (page: import('@playwright/test').Page) => page.getByTestId(`proposal-group-${ORDER_ID}`)

test.describe('Agent supervision order group is compact (AUT-2223)', () => {
  for (const [width, height] of [[1280, 900], [768, 1024], [390, 844]] as const) {
    test(`WHEN three lines of one order are open THEN context appears once, titles differ, one amount per card (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const errors = watchErrors(page)
      await openSupervision(page, LINES)

      await expect(group(page)).toBeVisible()
      for (const kind of ['order', 'customer', 'vehicle']) {
        await expect(group(page).getByTestId(`${kind}-link-${ORDER_ID}`)).toHaveCount(1)
      }
      await expect(page.getByTestId(`proposal-group-header-${ORDER_ID}`).getByTestId(`order-link-${ORDER_ID}`)).toBeVisible()

      const titles = await group(page).locator('[data-testid^=proposal-title-]').allTextContents()
      expect(new Set(titles).size).toBe(3)
      expect(titles.join('|')).toContain('Teil: Bremsscheiben vorne · ')
      expect(titles.join('|')).toContain('Arbeit: Bremsscheiben wechseln · ')
      expect(titles.join('|')).not.toContain('Position zu WO-2026-0001')
      await expect(group(page).locator('[data-testid^=proposal-amount-]')).toHaveCount(0)

      await expectNoPageScroll(page)
      if (width === 390) expect((await group(page).boundingBox())!.height).toBeLessThanOrEqual(height * 1.5)
      await testInfo.attach(`order-group-compact-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN a line with quantity 2 is expanded THEN quantity and unit price show as a list (390px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const two = line('55555555-5555-4555-8555-555555555555', 'Bremsscheiben hinten', 'PART', 9000, 2)
    await openSupervision(page, [PART, two])

    await page.getByTestId(`toggle-preview-${two.id}`).click()
    const lines = page.getByTestId(`proposed-lines-${two.id}`)
    await expect(lines).toContainText('90,00')
    await expect(lines.locator('table')).toHaveCount(0)
    await expectNoPageScroll(page)
    await lines.scrollIntoViewIfNeeded()
    await testInfo.attach('order-group-line-details-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN only one line is open THEN the single card keeps order context, plain title and amount', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const single = line(LABOR.id, 'Bremsscheiben wechseln', 'LABOR', 19350)
    single.effective_summary.amount_eur = 193.5
    await openSupervision(page, [single])

    await expect(page.getByTestId(`proposal-title-${single.id}`)).toHaveText('Position zu WO-2026-0001 hinzufügen')
    await expect(page.getByTestId(`order-link-${ORDER_ID}`)).toBeVisible()
    await expect(page.getByTestId(`proposal-amount-${single.id}`)).toBeVisible()
    await expect(page.getByTestId(`proposed-lines-${single.id}`).locator('table')).toBeVisible()
    await testInfo.attach('order-single-card-unchanged-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
