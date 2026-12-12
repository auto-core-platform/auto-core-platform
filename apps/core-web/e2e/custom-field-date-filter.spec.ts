import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomer } from './utils/mock-factories'

/** AUT-1388: DATE custom-field filters use DateField (TT.MM.JJJJ) and stay inside the filter popover. */
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const w = viewport.width
  test.describe(`Custom field date filter at ${w}px (AUT-1388)`, () => {
    test.use({ viewport })

    test('WHEN a DATE field is filtered THEN the bounds fit the popover, show TT.MM.JJJJ and send ISO', async ({ page }, testInfo) => {
      await page.addInitScript(() => {
        window.localStorage.setItem('acp:ui-language', 'de')
        window.localStorage.setItem('e2e-custom-fields-enabled', 'true')
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) =>
        route.fulfill({
          json: [{ id: 'def-date', entity: 'CUSTOMER', key: 'next_service', label: 'Nächster Service', type: 'DATE', options: null, archived: false }],
        }),
      )
      await mockCursorList(page, { path: '/api/customers', rows: [createMockCustomer({ first_name: 'Anna', last_name: 'Huber' })] })
      const problems: string[] = []
      page.on('pageerror', (error) => problems.push(error.message))
      await new AutoCorePage(page, '').navigate('/customers')

      await page.getByRole('button', { name: 'Eigene Felder', exact: true }).click()
      const from = page.getByRole('textbox', { name: 'Von', exact: true })
      const to = page.getByRole('textbox', { name: 'Bis', exact: true })
      await from.fill('01.12.2026')
      await to.fill('31.12.2026')
      await expect(from).toHaveValue('01.12.2026')

      const popover = await page.locator('[data-radix-popper-content-wrapper]').boundingBox()
      for (const input of [from, to]) {
        const box = await input.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x + box!.width).toBeLessThanOrEqual(popover!.x + popover!.width)
      }
      await testInfo.attach(`custom-field-date-filter-de-${w}`, { body: await page.screenshot(), contentType: 'image/png' })

      const filtered = page.waitForRequest((request) => {
        const params = new URL(request.url()).searchParams
        return params.get('cf.next_service[gte]') === '2026-12-01' && params.get('cf.next_service[lte]') === '2026-12-31'
      })
      await page.getByRole('button', { name: 'Anwenden', exact: true }).click()
      await filtered
      expect(problems).toEqual([])
    })
  })
}
