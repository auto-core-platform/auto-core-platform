import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, mockConsentPage } from './utils/consent-page-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'

/**
 * AUT-2819: GDPR erasure blocker check, "Löschung vormerken", 1-month reply task,
 * and "Löschung jetzt möglich" human confirmation.
 */

const CUSTOMER_ID = 'cust-gdpr-2819'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const

const BLOCKED_ITEMS = [
  {
    category: 'OPEN_INVOICE',
    id: 'inv-1',
    reference: 'RE-2026-0001',
    amount: '15759.36',
    currency: 'EUR',
  },
  {
    category: 'OPEN_WORKSHOP_ORDER',
    id: 'wo-1',
    reference: 'WO-2026-0062',
    amount: null,
    currency: null,
  },
  {
    category: 'OPEN_WORKSHOP_ORDER',
    id: 'wo-2',
    reference: 'WO-2026-0071',
    amount: null,
    currency: null,
  },
]

type ErasureMockState = {
  blocked: boolean
  requestedAt: string | null
  dueAt: string | null
  completedAt: string | null
  erased: boolean
}

function buildStatusPayload(state: ErasureMockState) {
  const items = state.blocked ? BLOCKED_ITEMS : []
  const status = state.erased
    ? 'ERASED'
    : state.requestedAt && !state.blocked
      ? state.completedAt
        ? 'READY_FOR_ERASURE'
        : 'PENDING_REPLY'
      : state.requestedAt && state.blocked
        ? 'PENDING_BLOCKED'
        : state.blocked
          ? 'BLOCKED'
          : 'ELIGIBLE'

  const tasks: Array<{ kind: string; dueAt: string | null; completedAt: string | null }> = []
  if (!state.erased && state.requestedAt && !state.completedAt) {
    tasks.push({ kind: 'REPLY_TO_CUSTOMER', dueAt: state.dueAt, completedAt: null })
  }
  if (!state.erased && state.requestedAt && !state.blocked && state.completedAt) {
    tasks.push({ kind: 'ERASURE_READY_FOR_CONFIRMATION', dueAt: null, completedAt: null })
  }

  return {
    customerId: CUSTOMER_ID,
    state: status,
    erased: state.erased,
    erasureRequestedAt: state.requestedAt,
    erasureResponseDueAt: state.dueAt,
    erasureResponseCompletedAt: state.completedAt,
    blockers: {
      blocked: state.blocked,
      totalCount: items.length,
      totalAmount: state.blocked ? '15759.36' : '0.00',
      currency: 'EUR',
      items,
      countsByCategory: state.blocked ? { OPEN_INVOICE: 1, OPEN_WORKSHOP_ORDER: 2 } : {},
    },
    tasks,
  }
}

async function setupCustomerGdprMocks(page: Page, state: ErasureMockState) {
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) =>
    page.route(AutoCorePage.apiRouteMatcher(path), handler)

  await mockNoLegacyDocuments(page)
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: {
      connection: 'READY',
      tablets: [],
      tabletsUnavailable: false,
      defaultClientId: null,
      customerHasEmail: true,
    },
    revision: () => 1,
    isGranted: () => false,
    grantedExtras: () => ({}),
    privacyControllers: () => [
      {
        controllerLegalEntityId: LE_ID,
        controllerName: 'Autohaus Demo GmbH',
        customerType: 'PRIVATE',
        currentVersion: null,
        newVersionOpen: false,
        receipts: [],
        requests: [],
      },
    ],
    history: () => [],
  })

  await route(`/api/customers/${CUSTOMER_ID}/erasure-status`, (r) =>
    r.fulfill(json(buildStatusPayload(state))),
  )
  await route(`/api/customers/${CUSTOMER_ID}/erase-request`, (r) => {
    state.requestedAt = '2026-12-20T10:00:00.000Z'
    state.dueAt = '2027-01-20T10:00:00.000Z'
    return r.fulfill(json(buildStatusPayload(state)))
  })
  await route(`/api/customers/${CUSTOMER_ID}/erasure-response-complete`, (r) => {
    state.completedAt = '2026-12-20T11:00:00.000Z'
    return r.fulfill(json(buildStatusPayload(state)))
  })
  await route(`/api/customers/${CUSTOMER_ID}/erase`, (r) => {
    if (state.blocked) {
      return r.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'CUSTOMER_ERASURE_BLOCKED',
          count: BLOCKED_ITEMS.length,
          totalAmount: '15759.36',
          currency: 'EUR',
        }),
      })
    }
    state.erased = true
    return r.fulfill(json({ id: CUSTOMER_ID, erased: true, already_erased: false }))
  })
}

test.describe('Customer GDPR erasure (AUT-2819)', () => {
  for (const viewport of VIEWPORTS) {
    test(`blocks immediate erasure with list/count/sum at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await setupCustomerGdprMocks(page, {
        blocked: true,
        requestedAt: null,
        dueAt: null,
        completedAt: null,
        erased: false,
      })

      await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
      const card = page.getByTestId('customer-gdpr-erasure-card')
      await expect(card).toBeVisible()
      await card.getByRole('button', { name: 'DSGVO-Löschung' }).click()

      const dialog = page.getByTestId('gdpr-erasure-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByTestId('gdpr-erasure-blocked-summary')).toContainText('3')
      await expect(dialog.getByTestId('gdpr-erasure-blockers-list')).toContainText('RE-2026-0001')
      await expect(dialog.getByTestId('gdpr-erasure-blockers-list')).toContainText('WO-2026-0062')
      await expect(dialog.getByTestId('gdpr-erasure-confirm-btn')).toBeDisabled()

      await dialog.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await expect(dialog).toBeInViewport()
      await testInfo.attach(`gdpr-erasure-blocked-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('schedules erasure ("Löschung vormerken"), locks marketing, and allows confirmed erasure when unblocked', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const state: ErasureMockState = {
      blocked: true,
      requestedAt: null,
      dueAt: null,
      completedAt: null,
      erased: false,
    }
    await setupCustomerGdprMocks(page, state)

    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
    await page.getByTestId('customer-gdpr-erasure-card').getByRole('button', { name: 'DSGVO-Löschung' }).click()

    const dialog = page.getByTestId('gdpr-erasure-dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByTestId('gdpr-erasure-request-btn').click()
    await dialog.getByTestId('gdpr-erasure-request-confirm-btn').click()

    await expect(dialog.getByTestId('gdpr-marketing-locked-badge')).toBeVisible()
    await expect(dialog.getByTestId('gdpr-erasure-reply-task')).toBeVisible()
    await expect(dialog.getByTestId('gdpr-erasure-reply-draft')).toContainText('Art. 17 Abs. 3 lit. e DSGVO')
    await testInfo.attach('gdpr-erasure-scheduled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Last blocker disappears -> the reply is still open -> then "Löschung jetzt möglich"
    state.blocked = false
    await page.reload()
    await page.getByTestId('customer-gdpr-erasure-card').getByRole('button', { name: 'DSGVO-Löschung' }).click()
    await expect(dialog.getByTestId('gdpr-erasure-confirm-btn')).toBeDisabled()
    await expect(dialog.getByTestId('gdpr-ready-banner')).not.toBeVisible()
    await dialog.getByRole('button', { name: 'Als beantwortet markieren' }).click()
    await expect(dialog.getByTestId('gdpr-ready-banner')).toContainText('Löschung jetzt möglich')
    await expect(dialog.getByTestId('gdpr-erasure-confirm-btn')).toBeEnabled()
    await testInfo.attach('gdpr-erasure-ready-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByTestId('gdpr-erasure-confirm-btn').click()
    await expect(dialog).not.toBeVisible()
  })
})
