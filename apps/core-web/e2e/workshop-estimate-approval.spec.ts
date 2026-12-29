import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { openEstimateVersionMenu } from './utils/workshop-order-page'

/**
 * Advisor records the customer's decision, and records the overrun notice (AUT-355). The API is mocked the same way
 * as the estimate smoke spec: the backend contract itself is covered by the e2e suites in apps/core-api.
 */

const ORDER_ID = 'order-est-approval'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const COMMUNICATIONS = `/api/workshop/orders/${ORDER_ID}/communications`
const APPROVE_ADVISOR = /\/api\/workshop\/estimates\/([^/?]+)\/approve-advisor(\?.*)?$/
const OVERRUN_NOTIFY = `/api/workshop/orders/${ORDER_ID}/overrun/notify`
const VERSION_DETAIL = /\/api\/workshop\/estimates\/([^/?]+)(\?.*)?$/

type MockVersion = {
  id: string
  version: number
  status: 'SENT' | 'APPROVED' | 'DECLINED'
  approval: null | {
    id: string
    channel: 'PHONE' | 'IN_PERSON' | 'EMAIL' | 'LINK'
    decision: 'APPROVED' | 'DECLINED'
    decided_at: string
    amount_quoted_gross: string
    customer_reaction: 'AGREED' | null
    note: string | null
    recorded_by_user_id: string | null
    recorded_by_name: string | null
    recorded_at: string
    customer_name: string | null
  }
  revoked?: Array<Record<string, unknown>>
}

type MockState = {
  versions: MockVersion[]
  communications: Array<Record<string, unknown>>
  overrunNotice: null | Record<string, unknown>
  overrunWarning: null | Record<string, unknown>
}

/** Page errors and console errors of the flow. Unmocked background reads of the order page are not part of it. */
function watchForErrors(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  return problems
}

const SENT_AT = '2026-10-10T08:05:00.000Z'
const VALID_UNTIL = '2026-10-24T08:05:00.000Z'

function versionSummary(version: MockVersion) {
  return {
    id: version.id,
    version: version.version,
    status: version.status,
    sent_at: SENT_AT,
    valid_from: SENT_AT,
    valid_until: VALID_UNTIL,
    total_net: '180.00',
    total_tax: '36.00',
    total_gross: '216.00',
    snapshot_sha256: 'b'.repeat(64),
    legal_text_version: 'kv-legal-de-v1',
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    approval: version.approval,
    revoked_approvals: version.revoked ?? [],
  }
}

function estimateResponse(state: MockState) {
  return {
    id: 'est-approval-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0042',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: state.versions.map(versionSummary),
    overrun_warning: state.overrunWarning,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

type RecordedBody = {
  decision: 'APPROVED' | 'DECLINED'
  channel: 'PHONE' | 'IN_PERSON' | 'EMAIL'
  amount_quoted_gross: string
  note?: string
  customer_reaction?: 'AGREED'
  customer_name?: string
  customer_confirmed?: boolean
}

/** Mocks the order page, its estimate, timeline and the advisor decision. Returns the bodies the page posted. */
async function mockApprovalFlow(
  page: Page,
  state: MockState,
  order: ReturnType<typeof createMockWorkshopOrder>,
  customer: ReturnType<typeof createMockCustomer>,
  options: { refuse?: boolean; orderClosed?: boolean } = {},
): Promise<RecordedBody[]> {
  const recorded: RecordedBody[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [estimateResponse(state)] }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: state.communications }),
    })
  })
  await page.route(APPROVE_ADVISOR, async (route) => {
    const versionId = new URL(route.request().url()).pathname.split('/')[4] ?? ''
    const body = route.request().postDataJSON() as RecordedBody
    recorded.push(body)
    if (options.orderClosed) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'ESTIMATE_ORDER_CLOSED', message: 'refused' }),
      })
      return
    }
    if (options.refuse) {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'ESTIMATE_CUSTOMER_PROOF_INCOMPLETE', message: 'refused' }),
      })
      return
    }
    state.versions = state.versions.map((version) =>
      version.id === versionId
        ? {
            ...version,
            status: 'APPROVED',
            approval: {
              id: 'approval-1',
              channel: body.channel,
              decision: body.decision,
              decided_at: '2026-10-12T09:00:00.000Z',
              amount_quoted_gross: body.amount_quoted_gross,
              customer_reaction: body.customer_reaction ?? null,
              note: body.note ?? null,
              recorded_by_user_id: 'user-advisor',
              recorded_by_name: 'Anna Berger',
              recorded_at: '2026-10-12T09:00:00.000Z',
              customer_name: null,
            },
          }
        : version,
    )
    state.communications = [
      {
        id: 'approval-1',
        kind: 'ESTIMATE_APPROVAL',
        channel: body.channel,
        version: 1,
        occurred_at: '2026-10-12T09:00:00.000Z',
        status: null,
        decision: 'APPROVED',
        actor_name: null,
        ...(body.customer_name ? { customer_name: body.customer_name } : {}),
      },
    ]
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ...versionSummary(state.versions[0]), estimate_id: 'est-approval-1' }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) })
  })
  await page.route(VERSION_DETAIL, async (route) => {
    const versionId = new URL(route.request().url()).pathname.split('/').pop() ?? ''
    const version = state.versions.find((candidate) => candidate.id === versionId)
    if (!version) {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...versionSummary(version), estimate_id: 'est-approval-1' }),
    })
  })
  return recorded
}

/** Opens the order page and the decision dialog with the in-person channel chosen (AUT-1931). */
async function openCounterDialog(page: Page, options: { refuse?: boolean; orderClosed?: boolean } = {}): Promise<RecordedBody[]> {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0931', status: 'INTAKE', vehicle_id: 'veh-est-1' })
  const state: MockState = {
    versions: [{ id: 'v1', version: 1, status: 'SENT', approval: null }],
    communications: [],
    overrunNotice: null,
    overrunWarning: null,
  }
  const recorded = await mockApprovalFlow(page, state, order, createMockCustomer(), options)
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByRole('button', { name: 'Bestätigung erfassen' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Entscheidung' }).click()
  await page.getByRole('option', { name: 'Angenommen' }).click()
  await dialog.getByRole('combobox', { name: 'Kanal' }).click()
  await page.getByRole('option', { name: 'Persönlich' }).click()
  return recorded
}

async function checkCounterApproval(page: Page, testInfo: TestInfo, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  const problems = watchForErrors(page)
  const recorded = await openCounterDialog(page)
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: 'Bestätigung speichern' })
  await expect(dialog.getByText('Kunde bestätigt am Gerät')).toBeVisible()
  await expect(dialog.getByLabel('Notiz (Pflicht)')).toBeVisible()
  await expect(save).toBeDisabled()

  await dialog.getByLabel('Name des Kunden').fill('Maria Muster')
  await dialog.getByRole('checkbox').click()
  await expect(dialog.getByLabel('Notiz (optional)')).toBeVisible()
  await expect(save).toBeEnabled()
  for (const control of [dialog.getByLabel('Name des Kunden'), dialog.getByRole('checkbox').locator('xpath=ancestor::label')]) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
  }
  await save.scrollIntoViewIfNeeded()
  await testInfo.attach(`counter-proof-filled-note-optional-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

  await save.click()
  await expect(page.getByTestId('estimate-version-1')).toContainText('Beauftragt')
  const entry = page.getByText('Der Kunde Maria Muster hat den Kostenvoranschlag (Version 1) am Gerät beauftragt')
  await expect(entry).toBeVisible()
  expect(recorded[0]).toMatchObject({ channel: 'IN_PERSON', customer_name: 'Maria Muster', customer_confirmed: true })
  expect(recorded[0]).not.toHaveProperty('note')
  await entry.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await testInfo.attach(`counter-proof-timeline-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
}

test.describe('Workshop order: advisor-recorded approval and overrun notice', () => {
  test('advisor records a phone approval, and the version and the timeline show it', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0777', status: 'INTAKE', vehicle_id: 'veh-est-1' })
    const customer = createMockCustomer()
    const state: MockState = {
      versions: [{ id: 'v1', version: 1, status: 'SENT', approval: null }],
      communications: [],
      overrunNotice: null,
      overrunWarning: null,
    }

    await mockApprovalFlow(page, state, order, customer)

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    await expect(page.getByTestId('estimate-version-1')).toContainText('Gesendet')
    await page.getByRole('button', { name: 'Bestätigung erfassen' }).click()

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Entscheidung' }).click()
    await page.getByRole('option', { name: 'Angenommen' }).click()
    await dialog.getByRole('combobox', { name: 'Kanal' }).click()
    await page.getByRole('option', { name: 'Telefon' }).click()
    await dialog.getByRole('combobox', { name: 'Reaktion des Kunden' }).click()
    await page.getByRole('option', { name: 'Zugestimmt' }).click()
    await expect(dialog.getByLabel('Betrag brutto (EUR)')).toHaveValue('216,00')
    await dialog.getByLabel('Notiz (Pflicht)').fill('Telefonisch bestätigt, Termin am Freitag gewünscht.')
    await dialog.getByRole('button', { name: 'Bestätigung speichern' }).click()

    await expect(page.getByTestId('estimate-version-1')).toContainText('Beauftragt')
    await expect(page.getByTestId('estimate-approval-1')).toContainText(/Telefonisch beauftragt am .+ · aufgenommen von Anna Berger/)
    await expect(page.getByText('Die Beauftragung des Kostenvoranschlags (Version 1) wurde vom Berater erfasst (Telefon)')).toBeVisible()

    const planButton = page.getByTestId('estimate-next-steps').getByRole('button', { name: 'Termin planen' })
    await expect(planButton).toBeVisible()
    await planButton.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-approved-plan-appointment-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    // The planner takes the parameters out of the URL as soon as it has opened the sheet: listen before the click.
    const opened = page.waitForURL(new RegExp(`/workshop/planner\\?action=create&vehicleId=veh-est-1&orderId=${ORDER_ID}`), { waitUntil: 'commit' })
    await planButton.click()
    await opened
    await expect(page).toHaveURL(/\/workshop\/planner/)
    expect(problems).toEqual([])
  })

  test('after a decline the card offers to go to billing', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0779', status: 'IN_PROGRESS', vehicle_id: 'veh-est-1' })
    const state: MockState = {
      versions: [{ id: 'v1', version: 1, status: 'DECLINED', approval: null }],
      communications: [],
      overrunNotice: null,
      overrunWarning: null,
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    // Check-in done: the footer's single primary action is the billing button.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'ci-1', workshop_order_id: ORDER_ID, status: 'COMPLETED', revision: 1, completed_at: new Date().toISOString() }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [estimateResponse(state)] }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    const closeButton = page.getByTestId('estimate-next-steps').getByRole('button', { name: 'Zur Abrechnung' })
    await expect(closeButton).toBeVisible()
    await closeButton.scrollIntoViewIfNeeded()
    await closeButton.click()
    await expect(page.locator('#order-checkout button').first()).toBeFocused()
    await testInfo.attach('estimate-declined-to-billing-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('a version sent without email shows as a handover with sender and time in the timeline', async ({ page }, testInfo) => {
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (message) => {
      // Unmocked shell endpoints answer 502 in this spec; only the flow's own errors count.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    page.on('response', (response) => {
      const flowCall = /\/api\/workshop\/orders\/[^/?]+(\/communications|\/estimates)?$|\/api\/customers\//.test(new URL(response.url()).pathname)
      if (flowCall && response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`)
    })
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0777', status: 'IN_PROGRESS' })
    const customer = createMockCustomer()
    const state: MockState = {
      versions: [{ id: 'v2', version: 2, status: 'SENT', approval: null }],
      communications: [
        {
          id: 'v2',
          kind: 'ESTIMATE_HANDOVER',
          channel: null,
          version: 2,
          occurred_at: SENT_AT,
          status: null,
          decision: null,
          actor_name: 'Anna Berger',
        },
      ],
      overrunNotice: null,
      overrunWarning: null,
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [estimateResponse(state)] }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: state.communications }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    const entry = page.getByText('Der Kostenvoranschlag (Version 2) wurde ohne E-Mail übergeben (von Anna Berger)')
    await expect(entry).toBeVisible()
    await expect(page.getByText('10.10.2026, 10:05', { exact: true }).last()).toBeVisible()
    await entry.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-handover-without-email-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 800 })
    await expect(entry).toBeVisible()
    await entry.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-handover-without-email-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(failedResponses, 'failed API responses').toEqual([])
    expect(consoleErrors, 'console errors').toEqual([])
  })

  test('advisor records that the customer was told about an overrun, and the notice shows on the estimate', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0778', status: 'IN_PROGRESS' })
    const customer = createMockCustomer()
    const warning = {
      total_over_threshold: true,
      new_work_lines: true,
      approved_total_gross: '216.00',
      current_total_gross: '270.00',
      threshold_pct: '15.00',
      new_line_count: 1,
      detected_at: '2026-10-12T08:00:00.000Z',
      notified_at: null,
      notified_channel: null,
      notified_amount_gross: null,
      customer_reaction: null,
      note: null,
      requires_customer_notice: true,
    }
    const state: MockState = {
      versions: [{ id: 'v1', version: 1, status: 'APPROVED', approval: null }],
      communications: [],
      overrunNotice: null,
      overrunWarning: warning,
    }

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [estimateResponse(state)] }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: state.communications }),
      })
    })
    await page.route(OVERRUN_NOTIFY, async (route) => {
      const body = route.request().postDataJSON() as { channel: 'PHONE'; amount_quoted_gross: string; customer_reaction: 'AGREED'; note: string }
      state.overrunNotice = { id: 'notice-1', version: 1, notified_at: '2026-10-12T10:00:00.000Z', ...body }
      state.overrunWarning = {
        ...warning,
        notified_at: '2026-10-12T10:00:00.000Z',
        notified_channel: body.channel,
        notified_amount_gross: body.amount_quoted_gross,
        customer_reaction: body.customer_reaction,
        note: body.note,
        requires_customer_notice: false,
      }
      state.communications = [
        {
          id: 'notice-1',
          kind: 'OVERRUN_NOTIFICATION',
          channel: 'PHONE',
          version: 1,
          occurred_at: '2026-10-12T10:00:00.000Z',
          status: null,
          decision: null,
        },
      ]
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(state.overrunNotice) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(customer) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    await expect(page.getByTestId('estimate-overrun-banner')).toBeVisible()
    await page.getByRole('button', { name: 'Kunden informiert' }).click()

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Kanal' }).click()
    await page.getByRole('option', { name: 'Telefon' }).click()
    await dialog.getByRole('combobox', { name: 'Reaktion des Kunden' }).click()
    await page.getByRole('option', { name: 'Zugestimmt' }).click()
    await expect(dialog.getByLabel('Betrag brutto (EUR)')).toHaveValue('270,00')
    await dialog.getByLabel('Notiz (Pflicht)').fill('Zusatzarbeit am Bremssystem, Kunde stimmt zu.')
    await dialog.getByLabel('Betrag brutto (EUR)').fill('600')
    await expect(dialog.getByText(/Aktuell sind es .*270,00/)).toBeVisible()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText('Betrag prüfen')
    await dialog.getByRole('button', { name: 'Mitteilung speichern' }).scrollIntoViewIfNeeded()
    await testInfo.attach('overrun-notice-amount-mismatch-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByLabel('Betrag brutto (EUR)').fill('270,00')
    await dialog.getByRole('button', { name: 'Mitteilung speichern' }).click()

    // AUT-2655: the customer agreed to the current total, so the warning gives way to one neutral line.
    await expect(page.getByTestId('estimate-overrun-settled')).toContainText('Zugestimmt')
    await expect(page.getByTestId('estimate-overrun-banner')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Kunden informiert' })).toHaveCount(0)
    await expect(
      page.getByText('Der Kunde wurde über den Mehrbedarf gegenüber dem Kostenvoranschlag (Version 1) informiert (Telefon)'),
    ).toBeVisible()
    expect(problems).toEqual([])
  })
  test('counter approval at 768px: customer name and confirmation replace the required note, and the timeline names the customer', async ({ page }, testInfo) => {
    await checkCounterApproval(page, testInfo, { width: 768, height: 1024 })
  })

  test('counter approval at 375px: customer name and confirmation replace the required note, and the timeline names the customer', async ({ page }, testInfo) => {
    await checkCounterApproval(page, testInfo, { width: 375, height: 812 })
  })

  test('counter approval: without the customer proof the note stays required', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await openCounterDialog(page)
    const dialog = page.getByRole('dialog')
    const save = dialog.getByRole('button', { name: 'Bestätigung speichern' })
    await dialog.getByLabel('Name des Kunden').fill('Maria Muster')
    await expect(save).toBeDisabled()
    await dialog.getByLabel('Name des Kunden').fill('')
    await expect(dialog.getByLabel('Notiz (Pflicht)')).toBeVisible()
    await expect(save).toBeDisabled()
    await save.scrollIntoViewIfNeeded()
    await testInfo.attach('counter-proof-empty-note-required-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByLabel('Notiz (Pflicht)').fill('Am Tresen zugestimmt')
    await expect(save).toBeEnabled()
  })

  test('advisor changes a recorded approval with a reason, and the version waits for approval again (AUT-3892)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = watchForErrors(page)
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0933', status: 'INTAKE', vehicle_id: 'veh-est-1' })
    const approval = {
      id: 'approval-9',
      channel: 'PHONE' as const,
      decision: 'APPROVED' as const,
      decided_at: '2026-10-12T09:00:00.000Z',
      amount_quoted_gross: '216.00',
      customer_reaction: null,
      note: 'Am Telefon zugesagt',
      recorded_by_user_id: 'user-advisor',
    }
    const state: MockState = {
      versions: [{ id: 'v1', version: 1, status: 'APPROVED', approval }],
      communications: [],
      overrunNotice: null,
      overrunWarning: null,
    }
    await mockApprovalFlow(page, state, order, createMockCustomer())
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/v1/revoke-decision'), async (route) => {
      bodies.push(route.request().postDataJSON())
      const revoked = {
        ...approval,
        revoked_at: '2026-10-12T10:00:00.000Z',
        revoked_by_name: 'Sam Berater',
        revoke_reason: 'Kunde hat abgesagt',
        revoked_by_customer: false,
      }
      state.versions = [{ id: 'v1', version: 1, status: 'SENT', approval: null, revoked: [revoked] }]
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ...versionSummary(state.versions[0]), estimate_id: 'est-approval-1' }),
      })
    })

    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await (await openEstimateVersionMenu(page, 1)).getByRole('menuitem', { name: 'Entscheidung ändern' }).click()
    const dialog = page.getByRole('dialog')
    const submit = dialog.getByRole('button', { name: 'Zurücknehmen' })
    await expect(submit).toBeDisabled()
    await dialog.getByLabel('Grund (Pflicht)').fill('Kunde hat abgesagt')
    await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('change-estimate-decision-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await submit.click()
    await expect(page.getByTestId('estimate-version-1')).toContainText('Gesendet')
    await expect(page.getByTestId('estimate-revoked-decisions')).toContainText('Kunde hat abgesagt')
    expect(bodies).toEqual([{ approval_id: 'approval-9', reason: 'Kunde hat abgesagt', revoked_by_customer: false }])
    expect(problems).toEqual([])
  })

  test('counter approval: a refusal from the server shows its message and keeps the dialog open', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const recorded = await openCounterDialog(page, { refuse: true })
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name des Kunden').fill('Maria Muster')
    await dialog.getByRole('checkbox').click()
    await dialog.getByRole('button', { name: 'Bestätigung speichern' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Name und Bestätigung des Kunden gehören zusammen.')
    expect(recorded).toHaveLength(1)
    await dialog.getByRole('alert').scrollIntoViewIfNeeded()
    await testInfo.attach('counter-proof-server-refusal-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a decision on a cancelled or invoiced order: the dialog says why it is refused (AUT-3873)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await openCounterDialog(page, { orderClosed: true })
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name des Kunden').fill('Maria Muster')
    await dialog.getByRole('checkbox').click()
    await dialog.getByRole('button', { name: 'Bestätigung speichern' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Der Auftrag ist storniert oder abgerechnet.')
    await dialog.getByRole('alert').scrollIntoViewIfNeeded()
    await testInfo.attach('advisor-decision-refused-order-closed-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
