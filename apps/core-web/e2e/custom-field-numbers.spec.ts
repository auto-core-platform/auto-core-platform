import { readFile } from 'node:fs/promises'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomer } from './utils/mock-factories'
import { openContactMore } from './utils/open-contact-more';
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' };

/** AUT-3526: German numbers in custom NUMBER fields are saved with their value and shown in German format. */
const definition = {
  id: 'def-laenge', entity: 'CUSTOMER', key: 'laenge', label: 'Länge', type: 'NUMBER', options: null, purpose: 'Test',
  personal_data: false, retention_class: 'PARENT_OBJECT', archived: false, show_as_column: true, sort_order: 0,
}

const fieldError = 'Länge: Zahl eingeben, z. B. 1.200 oder 12,5.'
const viewport = { width: 375, height: 812 }

async function setup(page: Page, language = 'de') {
  const problems: string[] = []
  // Notes, activity and other parts of the record page have no backend in this suite and are not part of the flow.
  const inFlow = (url: string) => /\/api\/(customers(\/cust-1|\/rec-new|\/capped-count)?$|custom-fields\/)/.test(new URL(url).pathname)
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    if (inFlow(request.url())) problems.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && inFlow(response.url())) problems.push(`http ${response.status()}: ${response.url()}`)
  })
  await page.addInitScript((uiLanguage) => {
    window.localStorage.setItem('acp:ui-language', uiLanguage)
    window.localStorage.setItem('e2e-custom-fields-enabled', 'true')
  }, language)
  await page.route(AutoCorePage.apiRouteMatcher('/api/custom-fields/definitions'), (route) => route.fulfill({ json: [definition] }))
  return problems
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** The customer file of `cust-1`; returns the values its NUMBER field was saved with. */
async function mockCustomerFile(page: Page, initial?: number) {
  let stored: unknown = initial
  const saved: unknown[] = []
  // The contact card sits below the tabs on phones (AUT-2837): a late history error there would move it mid-click.
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/customers\/cust-1\/activity/), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), async (route) => {
    if (route.request().method() === 'PATCH') {
      stored = route.request().postDataJSON().custom_fields.laenge
      saved.push(stored)
    }
    await route.fulfill({
      json: {
        id: 'cust-1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Musterfrau', legacy_ids: [], vehicles: [], vehicle_parties: [],
        sales_orders: [], workshop_orders: [], invoices: [],
        workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
        invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
        block_level: 'NONE', custom_fields: stored === undefined ? {} : { laenge: stored },
      },
    })
  })
  return saved
}

test.describe('Custom number fields (AUT-3526)', () => {
  test('WHEN numbers are edited in the customer file THEN they are saved as numbers and shown in German', async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const problems = await setup(page)
    const saved = await mockCustomerFile(page)
    await page.goto('/customers/cust-1')
    await openContactMore(page);
    const section = page.getByTestId('custom-fields-section-customer')
    const input = section.getByRole('textbox', { name: 'Länge' })
    const edit = async (current: string, typed: string) => {
      await section.getByRole('button', { name: current }).click()
      await input.fill(typed)
      await input.press('Enter')
    }

    await edit('Nicht angegeben', 'abc')
    await expect(section.getByRole('alert')).toHaveText(fieldError)
    expect(saved).toEqual([])
    await input.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'custom-number-detail-invalid-de-375')
    await input.press('Escape')

    await edit('Nicht angegeben', '1.200')
    const thousand = section.getByRole('button', { name: '1.200', exact: true })
    await expect(thousand).toBeVisible()
    await thousand.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'custom-number-detail-1200-de-375')

    await edit('1.200', '12,5')
    const decimal = section.getByRole('button', { name: '12,5', exact: true })
    await expect(decimal).toBeVisible()
    await decimal.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'custom-number-detail-12-5-de-375')
    expect(saved).toEqual([1200, 12.5])
    expect(problems).toEqual([])
  })

  test('WHEN "1.200" is typed in the English UI THEN the field asks and nothing is saved', async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const problems = await setup(page, 'en')
    const saved = await mockCustomerFile(page, 12.5)
    await page.goto('/customers/cust-1')
    await openContactMore(page, enCustomers.detail.contactMore);
    const section = page.getByTestId('custom-fields-section-customer')
    await section.getByRole('button', { name: '12.5', exact: true }).click()
    const input = section.getByRole('textbox', { name: 'Länge' })
    await input.fill('1.200')
    await input.press('Enter')

    await expect(section.getByRole('alert')).toHaveText('Länge: 1200 or 1.2? Type it that way.')
    await expect(input).toHaveValue('1.200')
    expect(saved).toEqual([])
    await input.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'custom-number-detail-ambiguous-en-375')
    expect(problems).toEqual([])
  })

  test('WHEN "1.200" is typed in "Neuer Kunde" THEN text is refused at the field and 1200 is saved', async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const problems = await setup(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) => route.fulfill({ json: { count: 0, isCapped: false } }))
    let created: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      if (route.request().method() === 'POST') {
        created = route.request().postDataJSON()
        await route.fulfill({ status: 201, json: { id: 'rec-new', ...created } })
        return
      }
      await route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50 } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/rec-new'), (route) => route.fulfill({ json: { id: 'rec-new', ...created } }))

    await page.goto('/customers?action=customer.create')
    const dialog = page.getByRole('dialog')
    const input = dialog.getByTestId('custom-fields-create-customer').getByLabel('Länge')
    await dialog.getByLabel('Vorname').fill('Max')
    await dialog.getByLabel('Nachname').fill('Muster')
    await dialog.getByLabel('Straße', { exact: true }).fill('Hauptstraße 1')
    await dialog.getByLabel('PLZ', { exact: true }).fill('1010')
    await dialog.getByLabel('Ort', { exact: true }).fill('Wien')
    await input.fill('abc')
    await dialog.getByRole('button', { name: 'Kunde anlegen' }).click()
    await expect(dialog.getByText(fieldError)).toBeVisible()
    await expect(input).toBeFocused()
    expect(created).toBeNull()
    await input.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot(page, testInfo, 'custom-number-create-invalid-de-375')

    await input.fill('1.200')
    await expect(dialog.getByText(fieldError)).toBeHidden()
    await shot(page, testInfo, 'custom-number-create-1200-de-375')
    await dialog.getByRole('button', { name: 'Kunde anlegen' }).click()
    await expect.poll(() => created?.custom_fields).toEqual({ laenge: 1200 })
    await expect(dialog).toBeHidden()
    expect(problems).toEqual([])
  })

  test('WHEN the customer list is filtered and exported THEN the numbers are German and the request is machine readable', async ({ page }, testInfo) => {
    const problems = await setup(page)
    await mockCursorList(page, {
      path: '/api/customers',
      rows: [
        createMockCustomer({ id: 'c-1', last_name: 'Huber', custom_fields: { laenge: 1200 } }),
        createMockCustomer({ id: 'c-2', last_name: 'Gruber', custom_fields: { laenge: 12.5 } }),
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/capped-count'), (route) => route.fulfill({ json: { count: 2, isCapped: false } }))
    await new AutoCorePage(page, '').navigate('/customers')
    await expect(page.getByRole('cell', { name: '1.200', exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: '12,5', exact: true })).toBeVisible()
    await shot(page, testInfo, 'custom-number-list-de-1280')

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: /CSV/ }).click()
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv).toContain('1.200')
    expect(csv).toContain('12,5')

    await page.getByRole('button', { name: 'Eigene Felder' }).click()
    const from = page.getByRole('textbox', { name: 'Von' })
    await from.fill('abc')
    await page.getByRole('button', { name: 'Anwenden' }).click()
    await expect(page.getByRole('alert').filter({ hasText: fieldError })).toBeVisible()
    await shot(page, testInfo, 'custom-number-filter-invalid-de-1280')

    await from.fill('1.200')
    const filtered = page.waitForRequest((request) => new URL(request.url()).searchParams.get('cf.laenge[gte]') === '1200')
    await page.getByRole('button', { name: 'Anwenden' }).click()
    await filtered
    expect(problems).toEqual([])
  })
})
