import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }

/** AUT-3701: two sessions on one vendor file (synthetic data, mocked API with the server's precondition). */
const VENDOR_ID = 'vendor-concurrent-3701'
const OLD_IBAN = 'AT611904300234573201'
const NEW_IBAN = 'DE89370400440532013000'
const NEW_IBAN_SHOWN = 'DE89 3704 0044 0532 0130 00'
const ACTOR = 'buchhaltung@example.test'
const DE = deFinance.vendors.detail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const COLUMNS: Record<string, string> = { iban: 'iban', bic: 'bic', addressCity: 'address_city', contacts: 'contacts' }

type Server = Record<string, unknown>

function createServer(): Server {
  return {
    ...createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter' }),
    iban: OLD_IBAN,
    bic: null,
    address_city: 'Wien',
    contacts: [],
  }
}

/** Attaches one session to the shared server state and collects its errors (the expected 409 aside). */
async function openSession(page: Page, server: Server) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    // Network failures are judged by URL below; the console line names none.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', (res) => {
    if (res.url().includes('/api/vendors') && res.status() >= 400 && res.status() !== 409) errors.push(`${res.url()} ${res.status()}`)
  })
  const route = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}${path}`), (r) => r.fulfill(json(body)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (r) => r.fulfill(json([])))
  await route('/bank-history', [])
  await route('/articles', [])
  await route('/payables', { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })
  await route('/invoices', { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })
  await route('/open-orders', { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (r) => {
    if (r.request().method() === 'PUT') {
      const { expected, ...data } = r.request().postDataJSON() as Record<string, unknown> & { expected: Record<string, unknown>; bankConfirmation?: unknown }
      delete data.bankConfirmation
      const fields = Object.keys(data).filter((key) => JSON.stringify(server[COLUMNS[key]] ?? '') !== JSON.stringify(expected[key] ?? ''))
      if (fields.length > 0) {
        return r.fulfill(json({ statusCode: 409, code: 'VENDOR_CHANGED_CONFLICT', fields: fields.join(','), changedBy: ACTOR }, 409))
      }
      for (const [key, value] of Object.entries(data)) server[COLUMNS[key]] = value
    }
    return r.fulfill(json({ ...server, purchase_orders: [], purchase_invoices: [] }))
  })
  await new AutoCorePage(page, 'Mahle Filter').navigate(`/vendors/${VENDOR_ID}`)
  await expect(page.getByTestId('vendor-bank-form')).toBeVisible()
  return errors
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

/** The error boundary logs nowhere the listeners can hear, so the page itself is checked. */
async function expectNoErrorPage(page: Page) {
  for (const title of [deCommon.errorBoundary.unexpectedTitle, enCommon.errorBoundary.unexpectedTitle]) {
    await expect(page.getByText(title)).toHaveCount(0)
  }
}

const addressForm = (page: Page) => page.getByTestId('vendor-address-form')
const saveButton = (page: Page) => page.getByTestId('vendor-save-bar').getByRole('button', { name: DE.saveBar.save })

/** An IBAN change needs a phone confirmation before the save button is enabled (AUT-3702). */
async function confirmIban(page: Page, bank = DE.bank) {
  await page.getByLabel(`${bank.confirmName} *`).fill('Frau Huber')
  await page.getByLabel(`${bank.confirmDate} *`).fill('15.01.2020')
}

async function expectFitsViewport(page: Page, width: number) {
  const box = (await page.getByTestId('vendor-conflict').boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(width)
}

/** The notice is on screen and the save bar (with the phone navigation below it) does not cover it. */
async function expectClearOfSaveBar(page: Page) {
  const notice = page.getByTestId('vendor-conflict')
  await expect(notice).toBeInViewport({ ratio: 1 })
  await expect
    .poll(async () => {
      const box = (await notice.boundingBox())!
      const bar = (await page.getByTestId('vendor-save-bar').boundingBox())!
      return box.y + box.height - bar.y
    })
    .toBeLessThanOrEqual(0)
}

for (const width of [375, 1280]) {
  test.describe(`Vendor concurrent edits at ${width}px (AUT-3701)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN only the BIC is saved after another session changed the IBAN THEN the new IBAN stays', async ({ page, context }, testInfo) => {
      const server = createServer()
      const parts = await openSession(page, server)
      const accountingPage = await context.newPage()
      const accounting = await openSession(accountingPage, server)

      await accountingPage.getByLabel(DE.bank.iban, { exact: true }).fill(NEW_IBAN)
      await confirmIban(accountingPage)
      await saveButton(accountingPage).click()
      await expect(accountingPage.getByText(DE.bank.saved)).toBeVisible()

      await page.getByLabel(DE.bank.bic, { exact: true }).fill('BKAUATWW')
      await saveButton(page).click()

      await expect(page.getByLabel(DE.bank.iban, { exact: true })).toHaveValue(NEW_IBAN_SHOWN)
      expect(server).toMatchObject({ iban: NEW_IBAN, bic: 'BKAUATWW' })
      await expectNoErrorPage(page)
      await expectNoErrorPage(accountingPage)
      await shot(page, testInfo, `vendor-concurrent-bic-keeps-iban-de-${width}`)
      expect([...parts, ...accounting]).toEqual([])
    })

    test('WHEN both sessions change the IBAN THEN the second keeps its input and sees the new value and the actor', async ({ page }, testInfo) => {
      const server = createServer()
      const errors = await openSession(page, server)
      server.iban = NEW_IBAN

      await page.getByLabel(DE.bank.iban, { exact: true }).fill('GB82 WEST 1234 5698 7654 32')
      await confirmIban(page)
      await saveButton(page).click()

      const notice = page.getByTestId('vendor-conflict')
      await expect(notice).toContainText(ACTOR)
      await expect(notice).toContainText(NEW_IBAN_SHOWN)
      await expect(page.getByLabel(DE.bank.iban, { exact: true })).toHaveValue('GB82 WEST 1234 5698 7654 32')
      expect(server.iban).toBe(NEW_IBAN)
      await expectFitsViewport(page, width)
      await expectClearOfSaveBar(page)
      await shot(page, testInfo, `vendor-concurrent-iban-conflict-de-${width}`)

      await saveButton(page).click()
      await expect(page.getByText(DE.bank.saved)).toBeVisible()
      await expect(notice).toHaveCount(0)
      await expect(page.getByLabel(DE.bank.iban, { exact: true })).toHaveValue('GB82 WEST 1234 5698 7654 32')
      expect(server.iban).toBe('GB82WEST12345698765432')
      await expectNoErrorPage(page)
      await shot(page, testInfo, `vendor-concurrent-iban-resaved-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN both sessions change the city THEN the second keeps its input and sees the new value', async ({ page }, testInfo) => {
      const server = createServer()
      const errors = await openSession(page, server)
      server.address_city = 'Graz'

      await addressForm(page).getByLabel(DE.address.city, { exact: true }).fill('Linz')
      await saveButton(page).click()

      await expect(page.getByTestId('vendor-conflict')).toContainText('Graz')
      await expect(addressForm(page).getByLabel(DE.address.city, { exact: true })).toHaveValue('Linz')
      expect(server.address_city).toBe('Graz')
      await expectFitsViewport(page, width)
      await expectClearOfSaveBar(page)
      await shot(page, testInfo, `vendor-concurrent-address-conflict-de-${width}`)

      await saveButton(page).click()
      await expect(page.getByText(DE.address.saved)).toBeVisible()
      await expect(page.getByTestId('vendor-conflict')).toHaveCount(0)
      await expect(addressForm(page).getByLabel(DE.address.city, { exact: true })).toHaveValue('Linz')
      expect(server.address_city).toBe('Linz')
      await expectNoErrorPage(page)
      await shot(page, testInfo, `vendor-concurrent-address-resaved-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN two sessions each add a contact THEN the second gets the conflict and saving again keeps both', async ({ page }, testInfo) => {
      const server = createServer()
      const errors = await openSession(page, server)
      await page.getByRole('button', { name: DE.contacts.edit }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: DE.contacts.add }).click()
      await dialog.getByLabel(DE.contacts.name).fill('Maier')
      server.contacts = [{ name: 'Huber', role: null, phone: null, email: null }]

      await dialog.getByRole('button', { name: deFinance.actions.save }).click()
      await expect(page.getByTestId('vendor-conflict')).toContainText(ACTOR)
      await expect(dialog.getByLabel(DE.contacts.name)).toHaveCount(2)
      await expect(page.getByTestId('vendor-conflict')).toBeInViewport({ ratio: 1 })
      await expectFitsViewport(page, width)
      // The viewport only: the dialog scrolls, a full-page shot would not show what the user sees.
      await testInfo.attach(`vendor-concurrent-contacts-conflict-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: deFinance.actions.save }).click()
      await expect(dialog).toBeHidden()
      for (const name of ['Huber', 'Maier']) {
        await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible()
      }
      await expectNoErrorPage(page)
      expect((server.contacts as Array<{ name: string }>).map((row) => row.name)).toEqual(['Huber', 'Maier'])
      await shot(page, testInfo, `vendor-concurrent-contacts-both-kept-de-${width}`)
      expect(errors).toEqual([])
    })
  })
}

test.describe('Vendor concurrent edits in English (AUT-3701)', () => {
  test.use({ viewport: { width: 375, height: 900 } })

  test('WHEN the IBAN conflicts THEN the notice is in English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    const server = createServer()
    const errors = await openSession(page, server)
    server.iban = NEW_IBAN
    const bank = enFinance.vendors.detail.bank

    await page.getByLabel(bank.iban, { exact: true }).fill('GB82 WEST 1234 5698 7654 32')
    await confirmIban(page, bank)
    await page.getByTestId('vendor-save-bar').getByRole('button', { name: enFinance.vendors.detail.saveBar.save }).click()

    await expect(page.getByTestId('vendor-conflict')).toContainText(`Changed meanwhile by ${ACTOR}`)
    await expectFitsViewport(page, 375)
    await expectClearOfSaveBar(page)
    await shot(page, testInfo, 'vendor-concurrent-iban-conflict-en-375')
    await expectNoErrorPage(page)
    expect(errors).toEqual([])
  })
})
