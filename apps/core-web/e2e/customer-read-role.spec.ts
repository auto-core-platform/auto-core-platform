import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { openContactMore } from './utils/open-contact-more'
import { DE_CUSTOMERS } from './helpers/de-customers'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }

const ID = 'cust-read-role'
const CUSTOMER = createMockCustomer({ id: ID, first_name: 'Rosa', last_name: 'Leser', email: 'rosa@example.at' })
/** Endpoints the accounting role has no permission for: the pages must not call them at all. */
const FORBIDDEN_FOR_ACCOUNTING = [
  '/api/labor/price-groups',
  '/api/parts-price-groups',
  '/communication-preferences',
  '/communication-history',
  '/privacy-declarations',
  '/api/tyre-sets/',
  '/api/vehicles/',
  '/notes',
]

type Role = 'ACCOUNTING' | 'SALES' | 'ADMIN'

async function openAs(page: Page, role: Role, path: string) {
  const forbidden: string[] = []
  page.on('request', (request) => {
    if (FORBIDDEN_FOR_ACCOUNTING.some((part) => request.url().includes(part))) forbidden.push(request.url())
  })
  await ensureDefaultScopeContextHandshake(page)
  await mockNoLegacyDocuments(page)
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  for (const endpoint of ['/api/me/sites', '/api/saved-views', `/api/customers/${ID}/notes`]) {
    await page.route(AutoCorePage.apiRouteMatcher(endpoint), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${ID}/summary`), (route) => route.fulfill({ json: { count: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) => route.fulfill({ json: { invoiceCount: 0, totalOutstanding: '0.00', totalOverdue: '0.00' } }))
  // The invoice tab reads the open items too (AUT-2824); the accounting role may.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/receivables(\?.*)?$/), (route) => route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50 } } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) => route.fulfill({ json: { count: 1, isCapped: false } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([CUSTOMER]) }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${ID}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse({ ...CUSTOMER, vat_id: null, address_street: null }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${ID}/activity`)), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  )
  await page.goto(path)
  return forbidden
}

const attach = async (page: Page, name: string, fullPage = false) => {
  await test.info().attach(name, { body: await page.screenshot({ fullPage }), contentType: 'image/png' })
}

async function openPalette(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByRole('dialog').getByRole('combobox')
  await expect(input).toBeVisible()
  await input.fill(query)
}

const openRowMenu = (page: Page) => page.getByRole('button', { name: /Aktionen für Kunde Rosa Leser/ }).click()

/** The header button or the Cmd+K entry that creates a customer. */
const CREATE_NAMES = new RegExp(`${deCustomers.list.addCustomer}|${deNav.globalSearch.quickActions.createCustomer.label}`)

test.describe('Customer pages offer only what the role may do (AUT-2826)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]]) {
    test(`WHEN ACCOUNTING opens the customer list THEN there is no create, delete or order action at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      const errors = trackErrors(page)
      const forbidden = await openAs(page, 'ACCOUNTING', '/customers?action=customer.create')
      await expect(page.getByText('Rosa Leser').first()).toBeVisible()
      await expect(page.getByRole('button', { name: CREATE_NAMES })).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await attach(page, `customer-list-accounting-read-only-de-${width}`)

      await openPalette(page, 'Kunde')
      await expect(page.getByRole('option', { name: CREATE_NAMES })).toHaveCount(0)
      await attach(page, `customer-list-accounting-palette-no-create-de-${width}`)
      expect(forbidden).toEqual([])
      expect(errors).toEqual([])
    })

    test(`WHEN ACCOUNTING opens a customer file and its tabs THEN only the payment terms are editable and nothing answers 403 at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      const errors = trackErrors(page)
      const forbidden = await openAs(page, 'ACCOUNTING', `/customers/${ID}?tab=consent`)
      await openContactMore(page)
      await expect(page.getByRole('button', { name: deCustomers.dialog.paymentTerms.save, exact: true })).toBeVisible()
      await expect(page.getByRole('tab', { name: deCustomers.detail.tabs.activity, exact: true })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('tab', { name: deCustomers.consent.tab })).toHaveCount(0)
      for (const name of [deCustomers.detail.startService, deCustomers.detail.newEstimate]) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
      }
      await expect(page.getByRole('link', { name: deCustomers.detail.newSalesOrder })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /hinzufügen|bearbeiten/i })).toHaveCount(0)
      await attach(page, `customer-file-accounting-read-only-de-${width}`, true)

      for (const tab of [deCustomers.detail.tabs.activeOrders, deCustomers.detail.tabs.invoices, deCustomers.detail.tabs.vehicles]) {
        await page.getByRole('tab', { name: tab }).click()
        await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
      }
      await openPalette(page, deCustomers.detail.startService)
      await expect(page.getByRole('option', { name: deCustomers.detail.startService })).toHaveCount(0)
      expect(forbidden).toEqual([])
      expect(errors).toEqual([])
    })
  }

  test('WHEN ACCOUNTING opens the row menu THEN it matches Cmd+K: open only', async ({ page }) => {
    await openAs(page, 'ACCOUNTING', '/customers')
    await openRowMenu(page)
    await expect(page.getByRole('menuitem', { name: deCustomers.list.actions.open })).toBeVisible()
    for (const name of [deCustomers.list.delete, deCustomers.detail.startService, deCustomers.detail.newSalesOrder]) {
      await expect(page.getByRole('menuitem', { name })).toHaveCount(0)
    }
    await attach(page, 'customer-row-menu-accounting-de')
  })

  for (const role of ['SALES', 'ADMIN'] as const) {
    test(`WHEN ${role} opens list, row menu and file THEN all actions stay`, async ({ page }) => {
      await openAs(page, role, '/customers')
      await expect(page.getByRole('button', { name: DE_CUSTOMERS.list.addCustomer })).toBeVisible()
      await openRowMenu(page)
      for (const name of [deCustomers.list.delete, deCustomers.detail.startService, deCustomers.detail.newSalesOrder]) {
        await expect(page.getByRole('menuitem', { name })).toBeVisible()
      }
      await attach(page, `customer-row-menu-${role.toLowerCase()}-all-actions-de`)

      await page.goto(`/customers/${ID}`)
      await expect(page.getByRole('button', { name: deCustomers.detail.startService })).toBeVisible()
      await expect(page.getByRole('link', { name: deCustomers.detail.newSalesOrder })).toBeVisible()
      await expect(page.getByRole('button', { name: deCustomers.dialog.paymentTerms.save, exact: true })).toHaveCount(role === 'ADMIN' ? 1 : 0)
      await expect(page.getByRole('tab', { name: deCustomers.consent.tab })).toBeVisible()
      await attach(page, `customer-file-${role.toLowerCase()}-all-actions-de`, true)
    })
  }
})
