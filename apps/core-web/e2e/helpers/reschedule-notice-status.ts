import type { Page } from '@playwright/test'
import type { RescheduleNoticeStatus } from '../../src/api/workshop-reschedule-notice'
import { AutoCorePage } from '../pom/AutoCorePage'

/** What "Kunde informieren" loads before it opens (AUT-4147): a reachable customer unless overridden. */
export async function mockRescheduleNoticeStatus(page: Page, orderId: string, overrides: Partial<RescheduleNoticeStatus> = {}) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/reschedule-notice/status`), (route) =>
    route.fulfill({
      json: {
        pending: true,
        previousStartAt: '2026-08-17T05:30:00.000Z',
        newStartAt: '2026-08-17T08:30:00.000Z',
        timeZone: 'Europe/Vienna',
        phone: '+43 660 1234567',
        email: 'susi.sorglos@example.at',
        emailBlock: null,
        ...overrides,
      } satisfies RescheduleNoticeStatus,
    }),
  )
}
