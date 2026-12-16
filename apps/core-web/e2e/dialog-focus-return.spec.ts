import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import salesDe from '../../../locales/de/sales.json' with { type: 'json' }
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'

/**
 * AUT-2614: dialogs and sheets opened by state (no Radix trigger) returned focus to <body> on Escape.
 * The shared primitives now hand focus back to the element that was focused when they opened.
 */

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const CUSTOMER = createMockCustomer({ id: 'cust-focus-1', first_name: 'Klaus', last_name: 'Kombi', email: 'klaus@example.at' })

async function mockCustomers(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(json(createMockListResponse([CUSTOMER])))
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/customers\/(?!capped-count)[^/?]+$/), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(json(CUSTOMER))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) =>
    route.fulfill(json({ count: 1, isCapped: false })),
  )
}

async function mockInvoices(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await mockCursorList(page, { path: '/api/sales/invoices', rows: [], unpaged: 'array' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) =>
    route.fulfill(json({ total: 0, sales_order_total: 0, workshop_order_total: 0, sales_orders: [], workshop_orders: [] })),
  )
}

type Case = {
  slug: string
  title: string
  /** Navigates, and returns the element that must hold focus again after closing. */
  prepare: (page: Page) => Promise<Locator>
  open: (page: Page, opener: Locator) => Promise<void>
  overlay: (page: Page) => Locator
}

const CASES: Case[] = [
  {
    slug: 'customer',
    title: 'Escape on "+ Kunde" returns focus to the button',
    prepare: async (page) => {
      await mockCustomers(page)
      const corePage = new AutoCorePage(page, customersDe.list.addCustomer)
      await corePage.navigate('/customers')
      return corePage.createButton
    },
    open: async (_page, opener) => {
      await opener.focus()
      await opener.click()
    },
    overlay: (page) => page.getByRole('dialog'),
  },
  {
    slug: 'invoice',
    title: 'Escape on "+ Rechnung" returns focus to the button',
    prepare: async (page) => {
      await mockInvoices(page)
      const corePage = new AutoCorePage(page, salesDe.invoices.list.newInvoice)
      await corePage.navigate('/sales/invoices')
      return corePage.createButton
    },
    open: async (_page, opener) => {
      await opener.focus()
      await opener.click()
    },
    overlay: (page) => page.getByRole('dialog'),
  },
  {
    slug: 'palette',
    title: 'Strg+K closed with Escape returns focus to the previous element',
    prepare: async (page) => {
      await mockCustomers(page)
      const corePage = new AutoCorePage(page, customersDe.list.addCustomer)
      await corePage.navigate('/customers')
      return corePage.createButton
    },
    open: async (page, opener) => {
      await opener.focus()
      await page.keyboard.press('ControlOrMeta+k')
    },
    overlay: (page) => page.getByRole('dialog'),
  },
  {
    slug: 'peek-drawer',
    title: 'Enter on a customer row opens the peek drawer and Escape returns focus to the row',
    prepare: async (page) => {
      await mockCustomers(page)
      await new AutoCorePage(page, customersDe.list.addCustomer).navigate('/customers')
      // Phone: the focusable element is the tappable primary area of the list card, not the <li>.
      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'Kombi' }).first()
      await expect(row).toBeVisible()
      const isList = (await row.evaluate((node) => node.tagName)) === 'LI'
      return isList ? row.locator('[data-row-primary]') : row
    },
    open: async (_page, opener) => {
      await expect(opener).toBeVisible()
      await opener.focus()
      await opener.press('Enter')
    },
    overlay: (page) => page.getByTestId('entity-peek-sheet'),
  },
]

for (const width of [1280, 375]) {
  test.describe(`Focus returns to the opener at ${width}px (AUT-2614)`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const { slug, title, prepare, open, overlay } of CASES) {
      test(`${title} (de, ${width})`, async ({ page }, testInfo) => {
        const opener = await prepare(page)
        await open(page, opener)
        await expect(overlay(page)).toBeVisible()

        await page.keyboard.press('Escape')

        await expect(overlay(page)).toBeHidden()
        await expect(opener).toBeFocused()
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
        await testInfo.attach(`aut-2614-${slug}-focus-return-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  })
}
