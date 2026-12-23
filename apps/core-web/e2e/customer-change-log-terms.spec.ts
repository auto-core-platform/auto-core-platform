import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/**
 * AUT-2457: the customer change log is "Änderungsverlauf" in the button and the history chip. The target page lives in the
 * settings area, where the product decision (2026-12-14) keeps the admin name "Audit-Logs"; "Änderungsprotokoll" appears nowhere.
 */
const CUSTOMER_ID = 'cust-terms-001'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function mockCustomer(page: Page) {
  const routes: Array<[string | RegExp, unknown]> = [
    [/\/api\/tyre-sets\/by-customer\/.*/, []],
    [`/api/customers/${CUSTOMER_ID}`, createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' })],
    [
      new RegExp(`/api/customers/${CUSTOMER_ID}/activity`),
      {
        data: [
          {
            id: 'aud-1',
            type: 'audit',
            occurred_at: '2026-11-05T11:00:00.000Z',
            title: 'UPDATE',
            ref_id: 'aud-1',
            ref_link: null,
            summary: { action: 'UPDATE', changed_fields: ['phone'], diff: null },
          },
        ],
        meta: { nextCursor: null, hasNextPage: false, limit: 25 },
      },
    ],
    [new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] }],
    ['/api/legacy-documents', { data: [], next_cursor: null }],
    [/\/api\/audit-logs\/integrity$/, { status: 'OK', checkedEntries: 0, checkedAt: '2026-11-20T12:00:00.000Z', firstBrokenIndex: null, anchorStatus: 'OK', anchoredAt: null, retentionYears: 7 }],
    [/\/api\/audit-logs(\?.*)?$/, { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1 } }],
  ]
  for (const [path, body] of routes) {
    await page.route(typeof path === 'string' ? AutoCorePage.apiRouteMatcher(path) : path, (route) => route.fulfill(json(body)))
  }
}

for (const width of [375, 1280]) {
  test.describe(`Customer change log terms (AUT-2457) at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN the change log is opened from the customer detail THEN button and chip read Änderungsverlauf and no Änderungsprotokoll shows', async ({ page }, testInfo) => {
      await mockCustomer(page)
      await page.goto(`/customers/${CUSTOMER_ID}`)

      const button = page.getByTestId('audit-history-link')
      await expect(button).toHaveText('Änderungsverlauf')
      await expect(button).toHaveText(deCommon.actions.auditHistory)
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      const chip = page.getByRole('listitem').filter({ hasText: 'Änderungsverlauf' })
      await expect(chip.first()).toBeVisible()
      await expect(page.getByText('Änderungsprotokoll')).toHaveCount(0)
      await expect(page.getByText('Audit-Logs')).toHaveCount(0)
      await expectNoPageScroll(page)
      await testInfo.attach(`terms-customer-change-log-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await button.click()
      await expect(page).toHaveURL(/\/settings\/audit-logs\?.*filter_entityType=Customer/)
      // Settings area: the admin name stays (product decision 2026-12-14); the removed term never shows.
      await expect(page.getByText('Audit-Logs').first()).toBeVisible()
      await expect(page.getByText('Änderungsprotokoll')).toHaveCount(0)
      await testInfo.attach(`terms-customer-change-log-target-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
