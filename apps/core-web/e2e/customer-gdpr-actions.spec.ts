import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { watchErrors } from './helpers/agent-proposals'
import { erasureStatus } from './utils/erasure-status-data'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer } from './utils/mock-factories'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }

/** AUT-2820: access report, data export and erasure from the customer record and Strg+K, admins only. */
const customer = createMockCustomer({ id: 'cust-gdpr', first_name: 'Anna', last_name: 'Alpin' })
const { gdpr, list } = deCustomers
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const emptyPage = { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25, total: 0, page: 1 } }
/** Background reads of the record page and the shell; empty answers keep the flow free of network errors. */
const SHELL_MOCKS: [string, unknown][] = [
  ['/api/me/sites', []],
  ['/api/saved-views', { data: [] }],
  ['/api/workshop/resources', []],
  [`/api/customers/${customer.id}/notes`, { data: [] }],
  [`/api/customers/${customer.id}/activity`, emptyPage],
  [`/api/finance/legacy-open-items/customers/${customer.id}/summary`, { openCount: 0, totalOpen: '0.00' }],
  [`/api/finance/legacy-open-items/customers/${customer.id}/overdue-flag`, { hasOverdue: false }],
  ['/api/legacy-documents', emptyPage],
  [`/api/tyre-sets/by-customer/${customer.id}`, []],
  [
    `/api/customers/${customer.id}/erasure-status`,
    erasureStatus(customer.id, {
      state: 'BLOCKED',
      blockers: {
        blocked: true,
        totalCount: 1,
        totalAmount: '120.00',
        totalCredit: '0.00',
        currency: 'EUR',
        items: [{ category: 'OPEN_INVOICE', id: 'inv-1', reference: 'RE-2026-0001', amount: '120.00', currency: 'EUR' }],
        countsByCategory: { OPEN_INVOICE: 1 },
      },
    }),
  ],
]

async function open(page: Page, role?: 'SALES') {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(
    ([key, activeRole]) => {
      window.localStorage.setItem(key!, 'de')
      if (activeRole) window.localStorage.setItem('e2e-active-role', activeRole)
    },
    [UI_LANGUAGE_STORAGE_KEY, role ?? ''],
  )
  await ensureDefaultScopeContextHandshake(page)
  for (const [path, body] of SHELL_MOCKS) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
    route.fulfill(json({ referenceDate: '2026-01-01', totalOutstanding: '120.00', totalOverdue: '0.00', invoiceCount: 2 })),
  )
  // Strg+K searches on the server.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ contentType: 'application/x-ndjson', body: '' }),
  )
  await page.goto(`/customers/${customer.id}`)
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

test('WHEN an admin downloads from the record THEN both files arrive (de, 375px)', async ({ page }, testInfo) => {
  const errors = watchErrors(page)
  await page.route(/\/api\/customers\/cust-gdpr\/art(15|20)-export$/, (route) => route.fulfill(json({ customer })))
  await open(page)

  const card = page.getByTestId('customer-gdpr-card')
  await card.scrollIntoViewIfNeeded()
  for (const name of [gdpr.access, gdpr.export, gdpr.erase]) {
    const button = card.getByRole('button', { name })
    await expect(button).toBeVisible()
    await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  }

  for (const [name, prefix] of [[gdpr.access, gdpr.files.access], [gdpr.export, gdpr.files.export]] as const) {
    const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name }).click()])
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${prefix}-cust-gdpr-.*\\.json$`))
  }
  await attach(page, testInfo, 'customer-gdpr-card-de-375')
  expect(errors).toEqual([])
})

test('WHEN an admin picks the erasure in Strg+K THEN the dialog shows the open items (de, 375px)', async ({ page }, testInfo) => {
  const errors = watchErrors(page)
  await open(page)
  await expect(page.getByTestId('customer-gdpr-card')).toBeVisible()

  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog')
  const search = palette.getByRole('combobox')
  for (const query of ['Auskunft', 'DSGVO']) {
    await search.fill(query)
    await expect(palette.getByRole('option', { name: gdpr.access })).toBeVisible()
  }
  await palette.getByRole('option', { name: gdpr.erase }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(gdpr.dialog.title)).toBeVisible()
  await expect(dialog.getByTestId('gdpr-erasure-blockers-list')).toContainText('RE-2026-0001')
  await expect(dialog.getByRole('button', { name: gdpr.erase })).toBeDisabled()
  await attach(page, testInfo, 'customer-gdpr-erase-dialog-de-375')
  expect(errors).toEqual([])
})

test('WHEN SALES deletes a customer with history THEN no GDPR action and the toast says to ask an admin (de, 375px)', async ({
  page,
}, testInfo) => {
  await open(page, 'SALES')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alpin')
  await expect(page.getByTestId('customer-gdpr-card')).toHaveCount(0)

  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill(json({ code: 'CUSTOMER_HAS_ACTIVE_REFERENCES', message: 'refused' }, 400))
      : route.fulfill(json(customer)),
  )
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog')
  await palette.getByRole('combobox').fill(list.delete)
  await palette.getByRole('option', { name: list.delete }).first().click()
  await page.getByRole('alertdialog').getByRole('button', { name: list.delete, exact: true }).click()
  await expect(page.getByText(list.deleteBlockedAskAdmin)).toBeVisible()
  await attach(page, testInfo, 'customer-gdpr-sales-delete-refused-de-375')
})
