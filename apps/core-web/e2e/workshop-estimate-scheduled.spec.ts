import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEstimateSignatureReads } from './utils/workshop-order-page-mocks'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-1919: an advisor can quote a scheduled order before the appointment (create, send, record the decision),
 * and a closed order names the reason instead of the generic read-only text. The API is mocked like the estimate
 * smoke spec; the backend gate is covered by the status-list tests in apps/core-api and apps/core-web.
 */

const ORDER_ID = 'order-est-scheduled'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const COMMUNICATIONS = `/api/workshop/orders/${ORDER_ID}/communications`
const VERSION_SEND = /\/api\/workshop\/estimates\/([^/?]+)\/send(\?.*)?$/
const APPROVE_ADVISOR = /\/api\/workshop\/estimates\/([^/?]+)\/approve-advisor(\?.*)?$/
const VERSION_DETAIL = /\/api\/workshop\/estimates\/([^/?]+)(\?.*)?$/
const CONTACT_CONFIRMATION = 'Der Kunde hat mir diese E-Mail-Adresse für die Auftragskommunikation mitgeteilt.'
const SENT_AT = '2026-10-10T08:05:00.000Z'

type Approval = {
  id: string
  channel: 'PHONE'
  decision: 'APPROVED'
  decided_at: string
  amount_quoted_gross: string
  customer_reaction: 'AGREED'
  note: string
  recorded_by_user_id: string
  recorded_by_name: string
  recorded_at: string
  customer_name: null
}
type MockVersion = { status: 'DRAFT' | 'SENT' | 'APPROVED'; approval: Approval | null }
type MockState = { version: MockVersion | null; communications: Array<Record<string, unknown>> }

function versionSummary(version: MockVersion) {
  const sent = version.status !== 'DRAFT'
  return {
    id: 'v1',
    version: 1,
    status: version.status,
    sent_at: sent ? SENT_AT : null,
    valid_from: sent ? SENT_AT : null,
    valid_until: sent ? '2026-10-24T08:05:00.000Z' : null,
    total_net: sent ? '180.00' : null,
    total_tax: sent ? '36.00' : null,
    total_gross: sent ? '216.00' : null,
    snapshot_sha256: sent ? 'a'.repeat(64) : null,
    legal_text_version: sent ? 'kv-legal-de-v1' : null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    approval: version.approval,
  }
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

/** Order-page endpoints that are not mocked here answer 502 from the offline harness; only the estimate flow counts. */
const FLOW_URL = /\/(estimates|communications|customers)\b|\/api\/workshop\/orders\/[^/?]+(\?.*)?$/

/** Console errors, uncaught exceptions and failed or >= 400 responses of the estimate flow's own endpoints. */
function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    // "Failed to load resource" lines carry the URL of the failed request: only the flow's own endpoints count.
    const url = msg.location().url
    if (url && !FLOW_URL.test(url) && /^http/.test(url) && msg.text().startsWith('Failed to load resource')) return
    problems.push(`console: ${msg.text()}`)
  })
  page.on('requestfailed', (req) => {
    if (FLOW_URL.test(req.url())) problems.push(`requestfailed: ${req.url()}`)
  })
  page.on('response', (res) => {
    if (res.status() >= 400 && FLOW_URL.test(res.url())) problems.push(`${res.status()}: ${res.url()}`)
  })
  return problems
}

async function openOrder(page: Page, status: 'SCHEDULED' | 'COMPLETED', state: MockState) {
  const corePage = new AutoCorePage(page, 'Order')
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0001', status })
  const customer = createMockCustomer()
  const customerState = { contact_email_ok: false }

  await mockEstimateSignatureReads(page)

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(order)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), (route) =>
    route.fulfill(json({ data: state.communications })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
    if (route.request().method() === 'POST') {
      state.version = { status: 'DRAFT', approval: null }
      await route.fulfill(json({ id: 'est-1' }, 201))
      return
    }
    const data = state.version
      ? [
          {
            id: 'est-1',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0001',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [versionSummary(state.version)],
            overrun_warning: null,
            send_enabled: true,
            overrun_threshold_pct: '15.00',
          },
        ]
      : []
    await route.fulfill(json({ data }))
  })
  await page.route(VERSION_SEND, async (route) => {
    state.version = { status: 'SENT', approval: null }
    await route.fulfill(json({ id: 'v1' }))
  })
  await page.route(APPROVE_ADVISOR, async (route) => {
    const body = route.request().postDataJSON() as { amount_quoted_gross: string; note: string }
    state.version = {
      status: 'APPROVED',
      approval: {
        id: 'approval-1',
        channel: 'PHONE',
        decision: 'APPROVED',
        decided_at: '2026-10-12T09:00:00.000Z',
        amount_quoted_gross: body.amount_quoted_gross,
        customer_reaction: 'AGREED',
        note: body.note,
        recorded_by_user_id: 'user-advisor',
        recorded_by_name: 'Anna Berger',
        recorded_at: '2026-10-12T09:00:00.000Z',
        customer_name: null,
      },
    }
    state.communications = [
      {
        id: 'approval-1',
        kind: 'ESTIMATE_APPROVAL',
        channel: 'PHONE',
        version: 1,
        occurred_at: '2026-10-12T09:00:00.000Z',
        status: null,
        decision: 'APPROVED',
      },
    ]
    await route.fulfill(json({ ...versionSummary(state.version), estimate_id: 'est-1' }, 201))
  })
  await page.route(VERSION_DETAIL, async (route) => {
    if (!state.version || !route.request().url().includes('/estimates/v1')) {
      await route.fallback()
      return
    }
    await route.fulfill(json({ ...versionSummary(state.version), estimate_id: 'est-1' }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { contact_email_ok?: boolean }
      customerState.contact_email_ok = body.contact_email_ok === true
    }
    await route.fulfill(json({ ...customer, contact_email_ok: customerState.contact_email_ok }))
  })
  await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Workshop order: Kostenvoranschlag by order status', () => {
  test('advisor creates, sends and records the decision on a scheduled order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = collectProblems(page)
    const state: MockState = { version: null, communications: [] }
    await openOrder(page, 'SCHEDULED', state)

    const create = page.getByRole('button', { name: 'Kostenvoranschlag erstellen' })
    await expect(create).toBeVisible()
    await expect(page.getByTestId('estimate-empty-state')).toContainText('Noch kein Kostenvoranschlag')
    await create.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-scheduled-create-offered-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await create.click()
    await expect(page.getByTestId('estimate-version-1')).toContainText('Entwurf')

    await page.getByRole('button', { name: 'An Kunden senden' }).click()
    const sendDialog = page.getByRole('dialog')
    await sendDialog.getByRole('checkbox', { name: CONTACT_CONFIRMATION }).check()
    await sendDialog.getByRole('button', { name: 'Senden' }).click()
    await expect(page.getByTestId('estimate-version-1')).toContainText('Gesendet')

    await page.getByRole('button', { name: 'Bestätigung erfassen' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Entscheidung' }).click()
    await page.getByRole('option', { name: 'Angenommen' }).click()
    await dialog.getByRole('combobox', { name: 'Kanal' }).click()
    await page.getByRole('option', { name: 'Telefon' }).click()
    await dialog.getByRole('combobox', { name: 'Reaktion des Kunden' }).click()
    await page.getByRole('option', { name: 'Zugestimmt' }).click()
    await dialog.getByLabel('Notiz (Pflicht)').fill('Telefonisch bestätigt, Termin nächste Woche.')
    await dialog.getByRole('button', { name: 'Bestätigung speichern' }).click()

    await expect(page.getByTestId('estimate-derived-badge')).toContainText('Freigegeben')
    await expect(page.getByTestId('estimate-approval-1')).toContainText('Telefonisch freigegeben am')
    await page.getByTestId('estimate-derived-badge').scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-scheduled-decision-recorded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test('completed order explains why no estimate can be created', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const problems = collectProblems(page)
    await openOrder(page, 'COMPLETED', { version: null, communications: [] })

    const empty = page.getByTestId('estimate-empty-state')
    await expect(empty).toHaveText('Auftrag abgeschlossen – kein neuer KVA möglich')
    await expect(page.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toHaveCount(0)
    await empty.scrollIntoViewIfNeeded()
    await testInfo.attach('estimate-completed-reason-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
})
