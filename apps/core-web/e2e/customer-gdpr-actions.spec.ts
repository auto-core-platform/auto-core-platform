import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { watchErrors } from './helpers/agent-proposals'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer } from './utils/mock-factories'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }

/** AUT-2820: access report, data export and erasure from the customer record and Strg+K, admins only. */
const customer = createMockCustomer({ id: 'cust-gdpr', first_name: 'Anna', last_name: 'Alpin' })
const LANGUAGES = [
  { code: 'de', gdpr: deCustomers.gdpr },
  { code: 'en', gdpr: enCustomers.gdpr },
] as const
const WIDTHS = [375, 1280] as const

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
]

async function open(page: Page, width: number, language: 'de' | 'en', role?: 'SALES') {
  await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(
    ([key, value, activeRole]) => {
      window.localStorage.setItem(key!, value!)
      if (activeRole) window.localStorage.setItem('e2e-active-role', activeRole)
    },
    [UI_LANGUAGE_STORAGE_KEY, language, role ?? ''],
  )
  await ensureDefaultScopeContextHandshake(page)
  for (const [path, body] of SHELL_MOCKS) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
    route.fulfill(json({ referenceDate: '2026-01-01', totalOutstanding: '120.00', totalOverdue: '0.00', invoiceCount: 2 })),
  )
  await page.goto(`/customers/${customer.id}`)
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

for (const { code, gdpr } of LANGUAGES) {
  for (const width of WIDTHS) {
    test(`WHEN an admin opens the record THEN all three actions work (${code}, ${width}px)`, async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.route(/\/api\/customers\/cust-gdpr\/art(15|20)-export$/, (route) => route.fulfill(json({ customer })))
      await open(page, width, code)

      const card = page.getByTestId('customer-gdpr-card')
      await card.scrollIntoViewIfNeeded()
      for (const name of [gdpr.access, gdpr.export, gdpr.erase]) {
        const button = card.getByRole('button', { name })
        await expect(button).toBeVisible()
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await attach(page, testInfo, `customer-gdpr-card-${code}-${width}`)

      for (const [name, prefix] of [[gdpr.access, gdpr.files.access], [gdpr.export, gdpr.files.export]] as const) {
        const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name }).click()])
        expect(download.suggestedFilename()).toMatch(new RegExp(`^${prefix}-cust-gdpr-.*\\.json$`))
      }
      expect(errors).toEqual([])
    })

    test(`WHEN an admin erases THEN the dialog shows open items and needs the name (${code}, ${width}px)`, async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const erased: string[] = []
      await page.route(/\/api\/customers\/cust-gdpr\/erase$/, (route) => {
        erased.push(route.request().postData() ?? '')
        return route.fulfill(json({ id: customer.id, erased: true, already_erased: false }, 201))
      })
      await open(page, width, code)

      await page.getByTestId('customer-gdpr-card').getByRole('button', { name: gdpr.erase }).click()
      const dialog = page.getByRole('dialog')
      const confirm = dialog.getByRole('button', { name: gdpr.erase })
      await expect(dialog.getByTestId('erase-open-items')).toContainText('2 ')
      await expect(confirm).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(gdpr.dialog.typeNameReason)
      await attach(page, testInfo, `customer-gdpr-erase-unconfirmed-${code}-${width}`)

      await dialog.getByRole('textbox').fill('Anna Alpin')
      await expect(confirm).toBeEnabled()
      expect(erased).toEqual([])
      await confirm.click()
      await expect(dialog).toBeHidden()
      await expect(page.getByText(gdpr.erased)).toBeVisible()
      expect(erased).toEqual(['{}'])
      await attach(page, testInfo, `customer-gdpr-erased-${code}-${width}`)
      expect(errors).toEqual([])
    })

    test(`WHEN an admin searches Strg+K THEN the actions are found and run (${code}, ${width}px)`, async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await open(page, width, code)
      await expect(page.getByTestId('customer-gdpr-card')).toBeVisible()

      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog')
      const search = palette.getByRole('combobox')
      for (const query of ['DSGVO', code === 'de' ? 'Auskunft' : 'access']) {
        await search.fill(query)
        await expect(palette.getByRole('option', { name: gdpr.access })).toBeVisible()
      }
      await search.fill('DSGVO')
      await expect(palette.getByRole('option', { name: gdpr.erase })).toBeVisible()
      await attach(page, testInfo, `customer-gdpr-palette-${code}-${width}`)

      await palette.getByRole('option', { name: gdpr.erase }).click()
      await expect(page.getByRole('dialog').getByText(gdpr.dialog.title)).toBeVisible()
      expect(errors).toEqual([])
    })
  }
}

for (const { code, gdpr, list, notes } of [
  { code: 'de', ...deCustomers },
  { code: 'en', ...enCustomers },
] as const) {
  for (const width of WIDTHS) {
    test(`WHEN SALES opens the record THEN no action and a refused delete says to ask an admin (${code}, ${width}px)`, async ({
      page,
    }, testInfo) => {
      await open(page, width, code, 'SALES')
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Alpin')
      await expect(page.getByTestId('customer-gdpr-card')).toHaveCount(0)
      // Admins see "Datenschutz" below the notes, at the end of the left column: show that place.
      await page.getByText(notes.title, { exact: true }).evaluate((title) => title.scrollIntoView({ block: 'center' }))
      await attach(page, testInfo, `customer-gdpr-sales-record-${code}-${width}`)

      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) =>
        route.request().method() === 'DELETE'
          ? route.fulfill(json({ code: 'CUSTOMER_HAS_ACTIVE_REFERENCES', message: 'refused' }, 400))
          : route.fulfill(json(customer)),
      )
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog')
      await palette.getByRole('combobox').fill('DSGVO')
      for (const name of [gdpr.access, gdpr.export, gdpr.erase]) {
        await expect(palette.getByRole('option', { name })).toHaveCount(0)
      }
      await attach(page, testInfo, `customer-gdpr-sales-palette-${code}-${width}`)
      await palette.getByRole('combobox').fill(list.delete)
      await palette.getByRole('option', { name: list.delete }).first().click()
      await page.getByRole('alertdialog').getByRole('button', { name: list.delete, exact: true }).click()
      await expect(page.getByText(list.deleteBlockedAskAdmin)).toBeVisible()
      await attach(page, testInfo, `customer-gdpr-sales-delete-refused-${code}-${width}`)
    })
  }
}
