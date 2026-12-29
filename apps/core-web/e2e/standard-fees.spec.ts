import { expect, test } from './fixtures/test'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { trackErrors } from './utils/track-errors'

const ORDER_ID = 'WS-STANDARD-FEE-001'
const fees = deSettings.legalEntities.standardFees
const tle = DE_WORKSHOP.taskLineEditor

test.use({ viewport: { width: 375, height: 800 } })

test('WHEN a standard fee is created THEN it is found on an order and added with two clicks (AUT-4070)', async ({
  page,
}, testInfo) => {
  const errors = trackErrors(page)
  const entity = createMockLegalEntity()
  const saved: Array<Record<string, unknown>> = []
  const lines: unknown[] = []
  const get = (path: string, json: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: json() }))

  await mockScopeContextHandshake(page)
  await mockCommonSettingsApi(page)
  await get(`/api/legal-entities/${entity.id}/bank-accounts`, () => [])
  await get(`/api/legal-entities/${entity.id}/document-branding`, () => null)
  await get(`/api/legal-entities/${entity.id}/document-branding/footer-status`, () => ({ outdated: false }))
  await get('/api/legal-entities', () => [entity])
  await get(`/api/legal-entities/${entity.id}/accounting-profile`, () =>
    createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }),
  )
  await get('/api/sites', () => [])
  await get('/api/finance/revenue-groups', () => [])
  await get('/api/finance/revenue-groups/tax-rates', () => [20, 10, 0])
  await get('/api/labor/categories', () => ({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/standard-fees'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: saved })
    const body = route.request().postDataJSON() as Record<string, unknown>
    saved.push({ ...body, id: 'fee-oil', triggers: [], siteSettings: [] })
    await route.fulfill({ status: 201, json: saved[0] })
  })

  await page.goto(`/settings/legal-entities/${entity.id}/standard-fees`)
  await expect(page.getByText(fees.empty)).toBeVisible()
  await page.getByRole('button', { name: fees.add }).click()
  const dialog = page.getByRole('dialog', { name: fees.newTitle })
  await dialog.getByRole('button', { name: fees.examples.oil }).click()
  await dialog.getByLabel(`${fees.netPrice} *`).or(dialog.getByLabel(fees.netPrice)).first().fill('0,80')
  await testInfo.attach('standard-fee-new-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: fees.save }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(fees.examples.oil)).toBeVisible()
  const section = page.getByRole('region', { name: fees.title })
  await section.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await testInfo.attach('standard-fees-section-de-375', { body: await section.screenshot(), contentType: 'image/png' })

  const workshop = new WorkshopPOM(page)
  const vehicle = { make: 'Volkswagen', model: 'Golf VII' }
  await workshop.mockOrderDetails(ORDER_ID, vehicle, lines)
  // AUT-4461: the line search loads the customer's price group rate for free-text labor.
  await get('/api/customers/CUST-1', () => ({ id: 'CUST-1', labor_price_group_id: null }))
  await get('/api/labor/price-groups', () => ({ data: [] }))
  await get('/api/standard-fees/available', () => [{ id: 'fee-oil', name: fees.examples.oil, netPrice: 0.8, taxRate: 20 }])
  await get('/api/catalog/search', () => ({ labor: [], parts: [], meta: { laborCount: 0, partCount: 0, limit: 20 } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> }
    lines.splice(0, lines.length, ...body.items.map((item, index) => ({ ...item, id: `li-${index}` })))
    await route.fulfill({ json: workshop.orderPayload(ORDER_ID, vehicle, lines) })
  })

  await workshop.gotoOrder(ORDER_ID)
  await workshop.openTask('General Inspection')
  await workshop.searchCatalog('altöl')
  await page.getByRole('option', { name: fees.examples.oil }).click()
  await page.getByRole('button', { name: tle.add, exact: true }).click()

  await expect.poll(() => lines).toMatchObject([{ type: 'FEE', standardFeeId: 'fee-oil', unitPrice: 0.8 }])
  const line = page.locator('[data-line-item-id="li-0"]')
  await expect(line).toContainText(fees.examples.oil)
  await line.scrollIntoViewIfNeeded()
  expect(errors).toEqual([])
  await testInfo.attach('standard-fee-picked-on-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the loan conditions section is opened THEN the sample text can be adapted and approved (AUT-3992)', async ({
  page,
}, testInfo) => {
  const errors = trackErrors(page)
  const entity = createMockLegalEntity()
  const terms = deSettings.legalEntities.loanerTerms
  const get = (path: string, json: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: json() }))

  await mockScopeContextHandshake(page)
  await mockCommonSettingsApi(page)
  await get(`/api/legal-entities/${entity.id}/bank-accounts`, () => [])
  await get(`/api/legal-entities/${entity.id}/document-branding`, () => null)
  await get(`/api/legal-entities/${entity.id}/document-branding/footer-status`, () => ({ outdated: false }))
  await get('/api/legal-entities', () => [entity])
  await get(`/api/legal-entities/${entity.id}/accounting-profile`, () =>
    createMockAccountingProfile({ legal_entity_id: entity.id, tenant_id: entity.tenant_id }),
  )
  await get('/api/sites', () => [])
  await get('/api/workshop/loaner-terms', () => ({ current: null }))

  await page.goto(`/settings/legal-entities/${entity.id}/loaner-terms`)
  await page.getByRole('button', { name: terms.useSample }).click()
  await expect(page.getByRole('textbox', { name: terms.body, exact: true })).toHaveValue(/Wer fahren darf/)
  const approve = page.getByRole('button', { name: terms.approve })
  await expect.poll(async () => Math.round((await approve.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  expect(errors).toEqual([])
  const section = page.getByRole('region', { name: terms.title })
  await testInfo.attach('loaner-terms-settings-de-375', { body: await section.screenshot(), contentType: 'image/png' })
})
