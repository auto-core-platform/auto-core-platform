import { test, expect, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer } from './utils/mock-factories'
import { json, mockConsentPage } from './utils/consent-page-mock'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { pageOverflow } from './utils/phone-layout'
import { heightOf } from './utils/height-of'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }

/**
 * AUT-4333: advertising block and privacy objection on the customer page, and the list filter.
 * The API is mocked; the backend contract is covered by apps/core-api/test/customer-advertising-block.e2e-spec.ts.
 */

const CUSTOMER_ID = 'cust-block-001'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const B = deCustomers.advertisingBlock

type Flag = {
  active: boolean
  origin: 'IMPORT' | 'PERSON' | null
  set_at: string | null
  set_by_name: string | null
  removed_at: string | null
  removed_by_name: string | null
  removal_reason: string | null
  consent_event_id: string | null
}

const flag = (over: Partial<Flag> = {}): Flag => ({
  active: false,
  origin: null,
  set_at: null,
  set_by_name: null,
  removed_at: null,
  removed_by_name: null,
  removal_reason: null,
  consent_event_id: null,
  ...over,
})

const imported = (over: Partial<Flag> = {}) => flag({ active: true, origin: 'IMPORT', ...over })

type State = {
  mailStop: Flag
  objection: Flag
  writes: Array<{ path: string; body: unknown }>
  failLoad?: boolean
}

const newState = (over: Partial<State> = {}): State => ({ mailStop: flag(), objection: flag(), writes: [], ...over })

async function open(page: Page, state: State, options: { width?: number; role?: string; query?: string; lang?: string } = {}) {
  const { width = 375, role, query = '', lang = 'de' } = options
  await mockNoLegacyDocuments(page)
  await mockScopeContextHandshake(page)
  await page.addInitScript(
    ([language, activeRole]) => {
      window.localStorage.setItem('acp:ui-language', language)
      if (activeRole) window.localStorage.setItem('e2e-active-role', activeRole)
    },
    [lang, role ?? ''],
  )
  await page.setViewportSize({ width, height: 812 })
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: { connection: 'READY', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true },
    revision: () => 1,
    isGranted: () => false,
    privacyControllers: () => [],
    history: () => [],
  })
  const body = () => ({ customer_id: CUSTOMER_ID, mail_stop: state.mailStop, privacy_objection: state.objection })
  const route = (path: RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/advertising-block$`), (r) => {
    if (state.failLoad) return r.fulfill(json({ message: 'boom' }, 500))
    if (r.request().method() === 'POST') {
      state.writes.push({ path: 'set', body: r.request().postDataJSON() })
      state.mailStop = flag({ active: true, origin: 'PERSON', set_at: new Date().toISOString(), set_by_name: 'Sam Staff' })
    }
    return r.fulfill(json(body()))
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/advertising-block/remove`), (r) => {
    state.writes.push({ path: 'remove', body: r.request().postDataJSON() })
    state.mailStop = flag({ removed_at: new Date().toISOString(), removed_by_name: 'Sam Staff' })
    return r.fulfill(json(body(), 201))
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-objection/remove`), (r) => {
    state.writes.push({ path: 'lift', body: r.request().postDataJSON() })
    state.objection = flag({ removed_at: new Date().toISOString(), removed_by_name: 'Olga Owner' })
    return r.fulfill(json(body(), 201))
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/consent-texts`), (r) =>
    r.fulfill(json({ templateVersionId: 'tv-1', textVersion: '1', texts: [{ purpose: 'NEWSLETTER', channel: 'EMAIL', text: 'Ich möchte Angebote erhalten.' }] })),
  )
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/consent-grants`), (r) => {
    // A new proven consent: the server now offers it as removal evidence, the block stays set.
    if (state.mailStop.active) state.mailStop = { ...state.mailStop, consent_event_id: 'consent-new' }
    return r.fulfill(json({ revision: 2, recorded: 1 }, 201))
  })
  await route(new RegExp(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (r) =>
    r.fulfill(json({ count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' })),
  )
  await route(new RegExp(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/overdue-flag`), (r) =>
    r.fulfill(json({ customer_id: CUSTOMER_ID, has_overdue: false })),
  )
  await route(/\/api\/finance\/receivables\/summary(\?.*)?$/, (r) =>
    r.fulfill(json({ totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0, creditInvoiceCount: 0, buckets: [] })),
  )
  await page.goto(`/customers/${CUSTOMER_ID}${query}`)
}

const card = (page: Page) => page.getByTestId('advertising-block-card')

/** Local on purpose: the PR screenshot check only sees attach calls made in this file. */
async function evidence(page: Page, locator: ReturnType<Page['locator']>, testInfo: TestInfo, name: string) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(locator).toBeInViewport()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectFits(page: Page) {
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
}

test.describe('Customer advertising block (AUT-4333)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN an imported block exists THEN the customer page shows origin and unknown date (${width}px)`, async ({ page }, testInfo) => {
      await open(page, newState({ mailStop: imported() }), { width })
      await expect(card(page)).toContainText(B.blockedTitle)
      await expect(card(page)).toContainText(B.originImport)
      await expect(card(page)).toContainText(B.dateUnknown)
      await expectFits(page)
      const remove = card(page).getByRole('button', { name: B.mail_stop.remove })
      await expect.poll(heightOf(remove)).toBeGreaterThanOrEqual(44)
      await evidence(page, card(page), testInfo, `advertising-block-imported-de-${width}`)
    })
  }

  test('WHEN the customer has no block THEN no card is shown', async ({ page }, testInfo) => {
    await open(page, newState())
    await expect(page.getByRole('heading', { name: 'Maria Huber' })).toBeVisible()
    await expect(card(page)).toHaveCount(0)
    await testInfo.attach('advertising-block-none-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the block state cannot be loaded THEN an error with retry is shown', async ({ page }, testInfo) => {
    const state = newState({ mailStop: imported(), failLoad: true })
    await open(page, state)
    const retry = page.getByRole('main').getByRole('alert').first()
    await expect(retry).toBeVisible()
    await evidence(page, retry, testInfo, 'advertising-block-error-de-375')
    state.failLoad = false
    await retry.getByRole('button').click()
    await expect(card(page)).toBeVisible()
  })

  test('WHEN staff set the block THEN it is shown with the person', async ({ page }, testInfo) => {
    const state = newState()
    await open(page, state, { query: '?tab=consent' })
    await page.getByRole('button', { name: B.set }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(B.setText)
    await testInfo.attach('advertising-block-set-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: B.set }).click()
    await expect(card(page)).toContainText('Sam Staff')
    await expect(page.getByRole('button', { name: B.set })).toHaveCount(0)
    expect(state.writes.map((write) => write.path)).toEqual(['set'])
    await evidence(page, card(page), testInfo, 'advertising-block-set-de-375')
  })

  test('WHEN staff remove the block THEN a reason is required first', async ({ page }, testInfo) => {
    const state = newState({ mailStop: imported() })
    await open(page, state)
    await card(page).getByRole('button', { name: B.mail_stop.remove }).click()
    const dialog = page.getByRole('dialog')
    const confirm = dialog.getByRole('button', { name: B.mail_stop.remove })
    await expect(confirm).toBeDisabled()
    await expect(dialog).toContainText(B.missingEither)
    await testInfo.attach('advertising-block-remove-reason-missing-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByLabel(B.reason).fill('Kunde möchte wieder Angebote')
    await confirm.click()
    await expect(page.getByTestId('advertising-removed-mail_stop')).toContainText('Sam Staff')
    expect(state.writes).toEqual([{ path: 'remove', body: { reason: 'Kunde möchte wieder Angebote' } }])
    await evidence(page, card(page), testInfo, 'advertising-block-removed-de-375')
  })

  test('WHEN a new consent is recorded for a blocked customer THEN ACP says the block still applies and never removes it', async ({ page }, testInfo) => {
    const state = newState({ mailStop: imported() })
    await open(page, state, { query: '?tab=consent' })
    await page.getByRole('button', { name: deCustomers.consent.recordGrant }).click()
    await page.getByRole('dialog').getByRole('checkbox', { name: /^Newsletter · E-Mail$/ }).check()
    await page.getByRole('dialog').getByRole('button', { name: deCustomers.consent.confirmGrant }).click()

    const offer = page.getByRole('dialog').filter({ hasText: B.mail_stop.stillApplies })
    await expect(offer).toBeVisible()
    await testInfo.attach('advertising-block-still-applies-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await offer.getByRole('button', { name: B.keep }).click()

    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(card(page)).toContainText(B.newConsent)
    expect(state.writes).toEqual([])
    await evidence(page, card(page), testInfo, 'advertising-block-kept-after-consent-de-375')

    await card(page).getByRole('button', { name: B.mail_stop.remove }).click()
    await page.getByRole('dialog').getByRole('button', { name: B.mail_stop.remove }).click()
    await expect(page.getByTestId('advertising-removed-mail_stop')).toBeVisible()
    expect(state.writes).toEqual([{ path: 'remove', body: { consent_event_id: 'consent-new' } }])
  })

  test('WHEN a sales member sees a privacy objection THEN it is separate and cannot be lifted', async ({ page }, testInfo) => {
    await open(page, newState({ mailStop: imported(), objection: imported() }), { role: 'SALES' })
    const objection = page.getByTestId('advertising-block-privacy_objection')
    await expect(objection).toContainText(B.privacy_objection.title)
    await expect(objection).toContainText(B.adminOnly)
    await expect(objection.getByRole('button')).toHaveCount(0)
    await expect(page.getByTestId('advertising-block-mail_stop').getByRole('button')).toHaveCount(1)
    await evidence(page, objection, testInfo, 'privacy-objection-sales-de-375')
  })

  test('WHEN an owner lifts a privacy objection THEN a new consent and a reason are both required', async ({ page }, testInfo) => {
    const state = newState({ objection: imported() })
    await open(page, state)
    const objection = page.getByTestId('advertising-block-privacy_objection')
    await objection.getByRole('button', { name: B.privacy_objection.remove }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(B.reasonRequired).fill('Neue Einwilligung unterschrieben')
    await expect(dialog.getByRole('button', { name: B.privacy_objection.remove })).toBeDisabled()
    await expect(dialog).toContainText(B.missingConsent)
    await testInfo.attach('privacy-objection-consent-missing-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: B.keep }).click()

    state.objection = imported({ consent_event_id: 'consent-new' })
    await page.reload()
    await objection.getByRole('button', { name: B.privacy_objection.remove }).click()
    await dialog.getByLabel(B.reasonRequired).fill('Neue Einwilligung unterschrieben')
    await dialog.getByRole('button', { name: B.privacy_objection.remove }).click()
    await expect(page.getByTestId('advertising-removed-privacy_objection')).toBeVisible()
    expect(state.writes).toEqual([
      { path: 'lift', body: { reason: 'Neue Einwilligung unterschrieben', consent_event_id: 'consent-new' } },
    ])
    await evidence(page, card(page), testInfo, 'privacy-objection-lifted-de-375')
  })

  test('WHEN the UI is English THEN the block is shown in English', async ({ page }, testInfo) => {
    await open(page, newState({ mailStop: imported() }), { lang: 'en' })
    await expect(card(page)).toContainText(enCustomers.advertisingBlock.blockedTitle)
    await evidence(page, card(page), testInfo, 'advertising-block-imported-en-375')
  })

  test('WHEN the list filter is on THEN only blocked customers are requested', async ({ page }, testInfo) => {
    await mockNoLegacyDocuments(page)
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
    await page.setViewportSize({ width: 375, height: 812 })
    const all = [
      createMockCustomer({ id: 'c-free', first_name: 'Frida', last_name: 'Frei' }),
      createMockCustomer({ id: 'c-blocked', first_name: 'Berta', last_name: 'Blockiert' }),
    ]
    const requests = await mockCursorList(page, {
      path: '/api/customers',
      rows: all,
      filterRows: (rows, params) => (params.get('advertising_blocked') === 'true' ? [all[1]] : rows),
    })
    await page.goto('/customers')
    await expect(page.getByText('Frida Frei').first()).toBeVisible()
    const filter = page.getByTestId('customer-advertising-blocked-filter')
    await filter.click()
    await expect(filter).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Frida Frei')).toHaveCount(0)
    await expect(page.getByText('Berta Blockiert').first()).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('advertising_blocked') === 'true')).toBe(true)
    await expectFits(page)
    await testInfo.attach('customer-list-advertising-blocked-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
})
