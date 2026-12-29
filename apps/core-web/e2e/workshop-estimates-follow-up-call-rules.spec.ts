import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2539: follow-up call rules of the estimates list: disabled button with visible reason, one-click "keine Anrufe". */
const PATH = '/workshop/estimates'
const LIST_API = '/api/workshop/estimates'
const followUp = deVehicles.followUp
const text = deWorkshop.estimateList
const DAY = 86_400_000
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString()

type Reason = 'CONTACT_BLOCKED' | 'NOT_REQUESTED' | 'WINDOW_PASSED' | null

type Contact = 'GRANTED' | 'UNKNOWN' | 'BLOCKED'

const estimate = (n: number, overrides: Record<string, unknown> = {}) => ({
  version_id: `ver-cr-${n}`,
  estimate_number: `KV-2026-020${n}`,
  version: 1,
  status: 'SENT',
  order_id: `order-cr-${n}`,
  order_number: `WO-2026-020${n}`,
  customer_id: `cust-cr-${n}`,
  customer_name: `Huber ${n} GmbH`,
  vehicle_plate: `W-CR${n}`,
  sent_at: '2026-12-01T08:00:00.000Z',
  valid_until: inDays(10),
  decided_at: null,
  total_gross: '480.00',
  customer_phone: '+43 660 3333333',
  phone_contact: 'UNKNOWN' as Contact,
  phone_consent_allowed: true,
  requested_by_customer: true,
  follow_up_call_block_reason: null as Reason,
  follow_up: null,
  ...overrides,
})

const baseRows = () => [
  estimate(1),
  estimate(2, { requested_by_customer: false, phone_consent_allowed: false, follow_up_call_block_reason: 'NOT_REQUESTED' }),
  estimate(3, { valid_until: inDays(-2), status: 'EXPIRED', follow_up_call_block_reason: 'WINDOW_PASSED' }),
  estimate(4, { phone_contact: 'BLOCKED', phone_consent_allowed: false, follow_up_call_block_reason: 'CONTACT_BLOCKED' }),
]

async function mockEstimates(page: Page, rows = baseRows()) {
  await mockCursorList(page, { path: LIST_API, rows, unpaged: 'offset' })
  await page.route(/\/api\/workshop\/estimates\/[^/]+\/follow-ups$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
  })
  const blocked: string[] = []
  await page.route(/\/api\/workshop\/estimates\/[^/]+\/no-calls$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    blocked.push(id)
    const row = rows.find((candidate) => candidate.version_id === id)
    if (row) {
      row.phone_contact = 'BLOCKED'
      row.phone_consent_allowed = false
      row.follow_up_call_block_reason = 'CONTACT_BLOCKED'
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ customer_id: row?.customer_id, blocked_at: new Date().toISOString(), blocked_by_member_id: 'member-1' }),
    })
  })
  return blocked
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** The follow-up cell of a row (stand, button, reason line), scrolled into view, so the screenshot shows the button state. */
async function attachCell(testInfo: TestInfo, name: string, button: Locator) {
  const cell = button.locator('xpath=../..')
  await cell.scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await cell.screenshot(), contentType: 'image/png' })
}

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
  await new AutoCorePage(page, text.title).navigate(PATH)
  await expect(rowLocator(page, width).first()).toBeVisible()
}

const followUpButton = (page: Page, width: number, n: number) =>
  rowLocator(page, width).filter({ hasText: `KV-2026-020${n}` }).getByRole('button', { name: followUp.action })

test.describe('Kostenvoranschläge: Nachfass-Anruf-Regeln (AUT-2539)', () => {
  for (const width of [1280, 375]) {
    test(`unknown customer, requested estimate inside the validity: button active, no reason (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      await open(page, width)

      const button = followUpButton(page, width, 1)
      await expect(button).toBeEnabled()
      await expect(rowLocator(page, width).filter({ hasText: 'KV-2026-0201' }).getByTestId('disabled-reason')).toHaveCount(0)
      await expect(rowLocator(page, width).filter({ hasText: 'KV-2026-0201' }).getByTestId('customer-no-call-badge')).toHaveCount(0)
      if (width < 768) await expectNoPageScroll(page)
      await attachCell(testInfo, `estimates-follow-up-call-allowed-de-${width}`, button)
    })

    test(`not requested, validity over and blocked: button disabled with the reason below it (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      await open(page, width)

      const cases: Array<[number, string, string]> = [
        [2, text.followUpBlocked.NOT_REQUESTED, 'not-requested'],
        [3, text.followUpBlocked.WINDOW_PASSED, 'window-passed'],
        [4, text.followUpBlocked.CONTACT_BLOCKED, 'contact-blocked'],
      ]
      for (const [n, reason, name] of cases) {
        const button = followUpButton(page, width, n)
        await expect(button).toBeDisabled()
        const line = rowLocator(page, width).filter({ hasText: `KV-2026-020${n}` }).getByTestId('disabled-reason')
        await expect(line).toBeVisible()
        await expect(line).toHaveText(reason)
        await expect(button).toHaveAttribute('aria-describedby', (await line.getAttribute('id')) ?? '')
        await attachCell(testInfo, `estimates-follow-up-call-${name}-de-${width}`, button)
      }
      if (width < 768) await expectNoPageScroll(page)
    })

    test(`anti: no disabled follow-up button without a visible reason (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      await open(page, width)

      const buttons = page.getByRole('button', { name: followUp.action })
      const count = await buttons.count()
      expect(count).toBe(4)
      for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index)
        if (await button.isDisabled()) {
          const describedBy = await button.getAttribute('aria-describedby')
          expect(describedBy).toBeTruthy()
          await expect(page.locator(`[id="${describedBy}"]`)).toBeVisible()
          await attachCell(testInfo, `estimates-follow-up-disabled-with-reason-${index}-de-${width}`, button)
        }
      }
    })
  }

  for (const width of [1280, 375]) {
    test(`do-not-call badge shows only on the blocked customer, never on every row (${width}px, AUT-2534)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      await open(page, width)

      // Rows 1-3 are "unknown" (not requested, expired, allowed): no badge. Only row 4 is blocked.
      await expect(page.getByTestId('customer-no-call-badge').filter({ visible: true })).toHaveCount(1)
      await expect(
        rowLocator(page, width).filter({ hasText: 'KV-2026-0204' }).getByTestId('customer-no-call-badge').filter({ visible: true }),
      ).toBeVisible()
      for (const n of [1, 2, 3]) {
        await expect(
          rowLocator(page, width).filter({ hasText: `KV-2026-020${n}` }).getByTestId('customer-no-call-badge'),
        ).toHaveCount(0)
      }
      if (width < 768) await expectNoPageScroll(page)
      await page.getByTestId('customer-no-call-badge').filter({ visible: true }).scrollIntoViewIfNeeded()
      await attach(testInfo, `estimates-no-call-badge-blocked-only-de-${width}`, page)
    })
  }

  test('"Kunde will keine Anrufe" blocks the customer with one click and the row shows the reason (375px)', async ({ page }, testInfo) => {
    const blocked = await mockEstimates(page)
    await open(page, 375)

    await followUpButton(page, 375, 1).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: text.actions.noCalls })).toBeVisible()
    await attach(testInfo, 'estimates-no-calls-dialog-de-375', page)

    await dialog.getByRole('button', { name: text.actions.noCalls }).click()
    await expect(dialog).toHaveCount(0)
    expect(blocked).toEqual(['ver-cr-1'])

    await expect(followUpButton(page, 375, 1)).toBeDisabled()
    await expect(
      rowLocator(page, 375).filter({ hasText: 'KV-2026-0201' }).getByTestId('disabled-reason'),
    ).toHaveText(text.followUpBlocked.CONTACT_BLOCKED)
    await attach(testInfo, 'estimates-no-calls-blocked-row-de-375', page)
  })
})
