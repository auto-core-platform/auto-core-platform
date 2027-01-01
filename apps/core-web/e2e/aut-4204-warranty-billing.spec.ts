import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings, createMockInvoiceCreditContext, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }

/** AUT-4204: a warranty claim's decision reaches the invoice draft. */
const ORDER_ID = 'ws-aut-4204'
const CLAIM_ID = 'claim-4204'

type Status = 'SUBMITTED_EXTERNALLY' | 'APPROVED' | 'REJECTED'
type Scenario = {
  type: 'GARANTIE' | 'KULANZ'
  status: Status
  bearer: string
  invoices?: Array<{ id: string; status: string; cost_bearer: string }>
  language?: 'de' | 'en'
  externalReference?: string
  claimInvoices?: Array<{ id: string; number: string; status: string }>
  /** AUT-4229: net of the claimed line and the claim; 360 unless a test needs other figures. */
  claimed?: number
}

async function mockOrderWithClaim(page: Page, scenario: Scenario) {
  const state = {
    status: scenario.status,
    bearer: scenario.bearer,
    approved: null as string | null,
    differenceBearer: null as string | null,
    patches: [] as unknown[],
    drafts: [] as unknown[],
  }
  const claimed = scenario.claimed ?? 360
  const language = scenario.language ?? 'de'
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }

  const base = () =>
    createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-4204',
      status: 'COMPLETED',
      tasks: [
        {
          id: 'task-pump',
          title: 'Wasserpumpe aus-/einbauen',
          done: true,
          status: 'DONE',
          lineItems: [{ id: 'line-pump', type: 'LABOR', itemNo: 'LAB-WP', description: 'Wasserpumpe', qty: 1, unitPrice: claimed }],
          mechanicNotes: '',
        },
        {
          id: 'task-oil',
          title: 'Ölwechsel',
          done: true,
          status: 'DONE',
          lineItems: [{ id: 'line-oil', type: 'LABOR', itemNo: 'LAB-OIL', description: 'Ölwechsel', qty: 1, unitPrice: 120 }],
          mechanicNotes: '',
        },
      ],
    })
  const order = () => {
    const current = base()
    return {
      ...current,
      invoice: null,
      invoices: scenario.invoices ?? [],
      tasks: current.tasks.map((task) => ({ ...task, cost_bearer: task.id === 'task-pump' ? state.bearer : 'CUSTOMER' })),
    }
  }

  const claim = () => ({
    id: CLAIM_ID,
    workshopOrderId: ORDER_ID,
    type: scenario.type,
    status: state.status,
    complaint: 'Kühlmittelverlust',
    causeCorrection: null,
    claimedAmountNet: claimed.toFixed(2),
    linesNetAmount: claimed.toFixed(2),
    approvedAmountNet: state.approved,
    differenceBearer: state.differenceBearer,
    externalReference: scenario.externalReference ?? null,
    invoices: scenario.claimInvoices ?? [],
    decisionDate: state.status === 'SUBMITTED_EXTERNALLY' ? null : '2026-10-10',
    decisionNote: null,
    decisionOutcome: state.status === 'SUBMITTED_EXTERNALLY' ? null : state.status,
    submittedAt: '2026-10-10T08:00:00.000Z',
    closedAt: null,
    pdfGenerationError: null,
    createdAt: '2026-10-10T08:00:00.000Z',
    updatedAt: '2026-10-10T08:00:00.000Z',
    lines: [
      {
        id: 'wcl-1',
        workshopTaskLineItemId: 'line-pump',
        lineType: 'LABOR',
        itemNo: 'LAB-WP',
        description: 'Wasserpumpe',
        quantity: '1.000',
        unitPrice: claimed.toFixed(2),
        netAmount: claimed.toFixed(2),
      },
    ],
  })

  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const route = (path: string | RegExp) => AutoCorePage.apiRouteMatcher(path)

  // Background reads of the order page that this flow does not look at.
  const empty: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/settings/catalog-providers', []],
    [/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, []],
    ['/api/vehicles/veh-123', base().vehicle],
    ['/api/vehicles/veh-123/inspection-records', []],
    [/\/api\/vehicles\/veh-123\/notices.*/, { data: [] }],
    ['/api/workshop-orders/inspection-device-sources', { data: [] }],
    [/\/api\/workshop-orders\/ws-aut-4204\/measurements.*/, { data: [], meta: { total: 0 } }],
    [`/api/workshop-orders/${ORDER_ID}/tyre-measurements`, { data: [] }],
    [`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`, { data: [] }],
    [`/api/workshop/orders/${ORDER_ID}/check-in`, null],
    [`/api/workshop/orders/${ORDER_ID}/communications`, { data: [] }],
    [`/api/workshop/orders/${ORDER_ID}/mechanic-findings`, { data: [] }],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/sales/invoices/inv-draft-1', { id: 'inv-draft-1', status: 'DRAFT', items: [] }],
    [`/api/workshop/orders/${ORDER_ID}/documents`, { documents: [], photos: [] }],
    [`/api/workshop/orders/${ORDER_ID}/warranty-claims/${CLAIM_ID}/documents`, { data: [] }],
  ]
  for (const [path, body] of empty) await page.route(route(path), (r) => r.fulfill(json(body)))

  await page.route(route(`/api/workshop/orders/${ORDER_ID}`), (r) => r.fulfill(json(order())))
  await page.route(route(`/api/workshop/orders/${ORDER_ID}/estimates`), (r) => r.fulfill(json([])))
  await page.route(route(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (r) =>
    r.fulfill(json({ data: [claim()], meta: { total: 1 } })),
  )
  await page.route(route(`/api/workshop/orders/${ORDER_ID}/warranty-claims/${CLAIM_ID}`), async (r) => {
    if (r.request().method() === 'PATCH') {
      const body = r.request().postDataJSON() as { status?: Status; approvedAmountNet?: number; differenceBearer?: string }
      if (body.status) state.status = body.status
      if (body.approvedAmountNet != null) state.approved = body.approvedAmountNet.toFixed(2)
      if (body.differenceBearer) state.differenceBearer = body.differenceBearer
    }
    await r.fulfill(json(claim()))
  })
  await page.route(route(`/api/workshop/orders/${ORDER_ID}/tasks/task-pump`), async (r) => {
    const body = r.request().postDataJSON() as { costBearer: string }
    state.patches.push(body)
    state.bearer = body.costBearer
    await r.fulfill(json(order()))
  })
  // AUT-4749: the payer change asks for new prices first; here none would change, so no dialog opens.
  await page.route(route(`/api/workshop/orders/${ORDER_ID}/tasks/task-pump/price-change/preview`), (r) =>
    r.fulfill(json({ state: 'state-1', lines: [], unresolved: [], oldTotal: '360.00', newTotal: '360.00', newTotalWithManual: '360.00' })),
  )
  await page.route(route('/api/finance/settings'), (r) =>
    r.fulfill(json({ ...createMockFinanceSettings(), split_invoicing_enabled: true })),
  )
  await page.route(route(`/api/invoices/workshop-orders/${ORDER_ID}/cost-bearers`), (r) => {
    const group = (cost_bearer: string, net: number) => ({
      cost_bearer,
      total_net: net.toFixed(2),
      total_tax: (net * 0.2).toFixed(2),
      total_gross: (net * 1.2).toFixed(2),
      payer_missing: false,
    })
    const groups = state.bearer === 'CUSTOMER' ? [group('CUSTOMER', 480)] : [group('CUSTOMER', 120), group(state.bearer, 360)]
    return r.fulfill(json({ split_invoicing: true, groups, internal_net: null }))
  })
  await page.route(route(`/api/invoices/workshop-orders/${ORDER_ID}/payer-options`), (r) => {
    const proposals = ['WARRANTY', 'GOODWILL'].map((cost_bearer) => ({
      task_id: 'task-pump',
      cost_bearer,
      payer_customer_id: 'cust-maker',
      payer_name: 'Hersteller GmbH',
      source: 'SETTING',
    }))
    return r.fulfill(json({ task_proposals: proposals, task_payers: [], possible_payers: [] }))
  })
  await page.route(route('/api/invoices/drafts'), async (r) => {
    state.drafts.push(r.request().postDataJSON())
    await r.fulfill(json({ id: 'inv-draft-1', status: 'DRAFT', invoices: [] }, 201))
  })

  const workshop = language === 'en' ? enWorkshop : deWorkshop
  const enums = language === 'en' ? enEnums : deEnums
  return { state, W: workshop, billing: workshop.warranty.billing, bearer: enums.costBearer }
}

async function openClaim(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
}

async function openCheckout(page: Page, label: string) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByRole('button', { name: label, exact: true }).click()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function recordDecision(page: Page, open: string, confirm: string) {
  await page.getByRole('button', { name: open, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: confirm, exact: true }).click()
}

async function expectPhoneLayout(page: Page, testId: string) {
  expect(await pageOverflow(page)).toBe(0)
  expect(await controlsShorterThan44(page.getByTestId(testId))).toEqual([])
}

for (const width of [375, 1280]) {
  test.describe(`Warranty claim and billing (AUT-4204, DE ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test('approval: one click switches the task and the draft is created without a warning', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { state, W, billing, bearer } = await mockOrderWithClaim(page, {
        type: 'GARANTIE',
        status: 'SUBMITTED_EXTERNALLY',
        bearer: 'CUSTOMER',
      })

      await openClaim(page)
      await recordDecision(page, W.warranty.editor.recordApproval, W.warranty.decisionDialog.approve)
      const panel = page.getByTestId('claim-payer')
      await expect(panel).toContainText('Wasserpumpe aus-/einbauen')
      await expect(panel).toContainText('360,00')
      await panel.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await attach(page, testInfo, `aut-4204-approved-offer-de-${width}`)
      if (width === 375) await expectPhoneLayout(page, 'claim-payer')

      await panel.getByRole('button', { name: billing.switchTo.replace('{{payer}}', bearer.WARRANTY) }).click()
      await expect(panel).toContainText(billing.matches)
      await expect.poll(() => state.patches).toMatchObject([{ costBearer: 'WARRANTY', warrantyClaimId: CLAIM_ID }])
      await attach(page, testInfo, `aut-4204-approved-switched-de-${width}`)

      await openCheckout(page, W.checkout.primaryAction)
      const create = page.getByRole('button', { name: W.checkoutSummary.createDraft, exact: true })
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('claim-billing-warning')).toHaveCount(0)
      await create.click()
      await expect.poll(() => state.drafts.length).toBe(1)
      await attach(page, testInfo, `aut-4204-approved-draft-de-${width}`)
      expect(errors).toEqual([])
    })

    test('rejection: ACP asks who pays before the draft', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { state, W, billing, bearer } = await mockOrderWithClaim(page, {
        type: 'KULANZ',
        status: 'SUBMITTED_EXTERNALLY',
        bearer: 'GOODWILL',
      })

      await openClaim(page)
      await recordDecision(page, W.warranty.editor.recordRejection, W.warranty.decisionDialog.reject)
      const panel = page.getByTestId('claim-payer')
      await expect(panel.getByRole('heading', { name: billing.rejectedTitle })).toBeVisible()
      await panel.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await attach(page, testInfo, `aut-4204-rejected-question-de-${width}`)
      if (width === 375) await expectPhoneLayout(page, 'claim-payer')

      await panel.getByRole('button', { name: bearer.CUSTOMER, exact: true }).click()
      await expect(panel.getByRole('button', { name: bearer.CUSTOMER, exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => state.patches).toMatchObject([{ costBearer: 'CUSTOMER' }])

      await openCheckout(page, W.checkout.primaryAction)
      const create = page.getByRole('button', { name: W.checkoutSummary.createDraft, exact: true })
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('claim-billing-warning')).toHaveCount(0)
      await create.click()
      await expect.poll(() => state.drafts.length).toBe(1)
      await attach(page, testInfo, `aut-4204-rejected-draft-de-${width}`)
      expect(errors).toEqual([])
    })

    for (const [name, scenario, key] of [
      ['approved-mismatch', { type: 'GARANTIE', status: 'APPROVED', bearer: 'CUSTOMER' }, 'issueApproved'],
      ['rejected-mismatch', { type: 'KULANZ', status: 'REJECTED', bearer: 'GOODWILL' }, 'issueRejected'],
      ['open-claim', { type: 'GARANTIE', status: 'SUBMITTED_EXTERNALLY', bearer: 'CUSTOMER' }, 'issueOpen'],
    ] as const) {
      test(`warns with task and amount before billing: ${name}`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const { W, billing, bearer } = await mockOrderWithClaim(page, scenario)

        await openCheckout(page, W.checkout.primaryAction)
        const warning = page.getByTestId('claim-billing-warning')
        await expect(warning).toContainText('Wasserpumpe aus-/einbauen')
        await expect(warning).toContainText('360,00')
        await expect(warning).toContainText(billing[key].replace('{{payer}}', bearer[scenario.bearer]))
        await warning.evaluate((element) => element.scrollIntoView({ block: 'center' }))
        await attach(page, testInfo, `aut-4204-warning-${name}-de-${width}`)
        if (width === 375) await expectPhoneLayout(page, 'claim-billing-warning')
        expect(errors).toEqual([])
      })
    }
  })
}

test('issued invoice: the claim offers no switch (AUT-4204, EN 375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  const { state, billing, bearer } = await mockOrderWithClaim(page, {
    type: 'GARANTIE',
    status: 'APPROVED',
    bearer: 'CUSTOMER',
    invoices: [{ id: 'inv-issued', status: 'ISSUED', cost_bearer: 'CUSTOMER' }],
    language: 'en',
  })

  await openClaim(page)
  const panel = page.getByTestId('claim-payer')
  await expect(panel).toContainText(billing.billed)
  await expect(panel.getByRole('button', { name: billing.switchTo.replace('{{payer}}', bearer.WARRANTY) })).toHaveCount(0)
  expect(state.patches).toEqual([])
  await panel.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await attach(page, testInfo, 'aut-4204-issued-invoice-locked-en-375')
  expect(errors).toEqual([])
})

test('claim and invoice link to each other (AUT-4228, DE 375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  const { W } = await mockOrderWithClaim(page, {
    type: 'GARANTIE',
    status: 'APPROVED',
    bearer: 'WARRANTY',
    externalReference: 'HER-4228',
    claimInvoices: [{ id: 'inv-4228', number: 'RE-2026-4228', status: 'ISSUED' }],
  })
  const customer = { id: 'cust-maker', type: 'COMPANY', company_name: 'Hersteller GmbH', first_name: '', last_name: '' }
  const json = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill({ json: body }))
  await json('/api/sales/invoices/inv-4228', {
    id: 'inv-4228',
    status: 'ISSUED',
    invoice_number: 'RE-2026-4228',
    date: new Date().toISOString(),
    due_date: new Date().toISOString(),
    customer_id: customer.id,
    customer,
    workshop_order_id: ORDER_ID,
    total_net: '360.00',
    total_tax: '72.00',
    total_gross: '432.00',
    outstanding_amount: '432.00',
    paid_amount: '0.00',
    credited_amount: '0.00',
    items: [{ id: 'i1', description: 'Wasserpumpe', quantity: '1', unit_price: '360.00', tax_rate: 20, warranty_claim_id: CLAIM_ID }],
    warranty_claims: [{ id: CLAIM_ID, type: 'GARANTIE', external_reference: 'HER-4228' }],
  })
  await json('/api/invoices/inv-4228/settlement', {
    invoiceId: 'inv-4228',
    invoiceStatus: 'ISSUED',
    rksvMode: 'REQUIRED_EXTERNAL_KASSE',
    outstanding: '432.00',
    payment: null,
    bankPayments: [],
  })
  await json('/api/invoices/inv-4228/credit-notes', createMockInvoiceCreditContext({ remainingLines: [] }))
  await json('/api/invoices/inv-4228/deliveries', {
    deliveries: [],
    draft: { recipientEmail: null, message: '', attachmentName: 'RE-2026-4228.pdf', eInvoice: false },
  })

  await openClaim(page)
  await expect(page.getByRole('heading', { name: W.warranty.editor.invoices })).toBeVisible()
  await page.getByRole('link', { name: 'RE-2026-4228' }).click()

  const card = page.getByTestId('invoice-warranty-claims')
  const claimLink = card.getByRole('link', { name: `${W.warranty.type.GARANTIE} · HER-4228` })
  await expect(claimLink).toBeVisible()
  await expect(card).toContainText('Wasserpumpe')
  await claimLink.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await attach(page, testInfo, 'aut-4228-invoice-names-claim-de-375')
  await expectPhoneLayout(page, 'invoice-warranty-claims')

  await claimLink.click()
  await expect(page).toHaveURL(new RegExp(`garantie-kulanz\\?claim=${CLAIM_ID}`))
  await expect(page.getByRole('link', { name: 'RE-2026-4228' })).toBeVisible()
  expect(errors).toEqual([])
})

test('partial approval: 840 of 1200 stays visible up to billing (AUT-4229, DE 375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = trackErrors(page)
  const { state, W } = await mockOrderWithClaim(page, {
    type: 'GARANTIE',
    status: 'SUBMITTED_EXTERNALLY',
    bearer: 'WARRANTY',
    claimed: 1200,
  })
  const difference = W.warranty.difference

  await openClaim(page)
  await page.getByRole('button', { name: W.warranty.editor.recordApproval, exact: true }).click()
  const dialog = page.getByRole('dialog')
  const amount = dialog.getByLabel(difference.promisedLabel)
  await expect(amount).toHaveValue('1.200,00')
  await amount.fill('840')
  await expect(dialog.getByRole('status')).toContainText('360,00')
  const confirm = dialog.getByRole('button', { name: W.warranty.decisionDialog.approve, exact: true })
  await expect(confirm).toBeDisabled()
  await dialog.getByText(difference.bearer.CUSTOMER, { exact: true }).click()
  await expect(confirm).toBeEnabled()
  expect(await pageOverflow(page)).toBe(0)
  await attach(page, testInfo, 'aut-4229-approval-dialog-difference-de-375')
  await confirm.click()

  await expect.poll(() => [state.approved, state.differenceBearer]).toEqual(['840.00', 'CUSTOMER'])
  const row = page.getByRole('list', { name: W.warranty.list.aria }).getByRole('button')
  await expect(row).toContainText('Teilweise genehmigt')
  await expect(row).toContainText('840,00')
  await expect(row).toContainText('1.200,00')
  await row.evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await attach(page, testInfo, 'aut-4229-partial-claim-list-de-375')
  await expectPhoneLayout(page, 'claim-payer')

  await openCheckout(page, W.checkout.primaryAction)
  const warning = page.getByTestId('claim-billing-warning')
  await expect(warning).toContainText('360,00')
  await expect(warning).toContainText(difference.bearer.CUSTOMER)
  await expect(warning).toContainText(difference.notSplit)
  await warning.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await attach(page, testInfo, 'aut-4229-difference-before-billing-de-375')
  await expectPhoneLayout(page, 'claim-billing-warning')
  expect(errors).toEqual([])
})
