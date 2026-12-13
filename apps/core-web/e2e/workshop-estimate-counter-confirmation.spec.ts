import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * Counter approval (AUT-1931): the customer types their name and confirms on the device, so the advisor's note is
 * optional. The API is mocked like the other estimate specs; the backend rules are covered in apps/core-api.
 */

const ORDER_ID = 'order-est-counter'
const APPROVE_ADVISOR = /\/api\/workshop\/estimates\/([^/?]+)\/approve-advisor(\?.*)?$/
const VERSION_DETAIL = /\/api\/workshop\/estimates\/([^/?]+)(\?.*)?$/
const SENT_AT = '2026-10-10T08:05:00.000Z'

type Approval = {
  id: string
  channel: 'IN_PERSON'
  decision: 'APPROVED'
  decided_at: string
  amount_quoted_gross: string
  customer_reaction: null
  note: string | null
  recorded_by_user_id: string
}

function version(approval: Approval | null) {
  return {
    id: 'v1',
    version: 1,
    status: approval ? 'APPROVED' : 'SENT',
    sent_at: SENT_AT,
    valid_from: SENT_AT,
    valid_until: '2026-10-24T08:05:00.000Z',
    total_net: '180.00',
    total_tax: '36.00',
    total_gross: '216.00',
    snapshot_sha256: 'b'.repeat(64),
    legal_text_version: 'kv-legal-de-v1',
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    approval,
  }
}

async function mockOrder(page: Page, refuse: boolean) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0931', status: 'INTAKE', vehicle_id: 'veh-est-1' })
  const customer = createMockCustomer()
  let approval: Approval | null = null
  let communications: Array<Record<string, unknown>> = []
  const bodies: Array<Record<string, unknown>> = []
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(json(customer)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: 'est-counter-1',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0001',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [version(approval)],
            overrun_warning: null,
            send_enabled: true,
            overrun_threshold_pct: '15.00',
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill(json({ data: communications })),
  )
  await page.route(VERSION_DETAIL, (route) => {
    if (!route.request().url().includes('/estimates/v1')) return route.fallback()
    return route.fulfill(json({ ...version(approval), estimate_id: 'est-counter-1' }))
  })
  await page.route(APPROVE_ADVISOR, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    bodies.push(body)
    if (refuse) {
      await route.fulfill(json({ code: 'ESTIMATE_CUSTOMER_PROOF_INCOMPLETE', message: 'refused' }, 422))
      return
    }
    approval = {
      id: 'approval-1',
      channel: 'IN_PERSON',
      decision: 'APPROVED',
      decided_at: '2026-10-12T09:00:00.000Z',
      amount_quoted_gross: String(body.amount_quoted_gross),
      customer_reaction: null,
      note: (body.note as string | undefined) ?? null,
      recorded_by_user_id: 'user-advisor',
    }
    communications = [
      {
        id: 'approval-1',
        kind: 'ESTIMATE_APPROVAL',
        channel: 'IN_PERSON',
        version: 1,
        occurred_at: '2026-10-12T09:00:00.000Z',
        status: null,
        decision: 'APPROVED',
        actor_name: null,
        customer_name: body.customer_name,
      },
    ]
    await route.fulfill(json({ ...version(approval), estimate_id: 'est-counter-1' }, 201))
  })
  return bodies
}

function watchForErrors(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  return problems
}

async function openDialogInPerson(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByRole('button', { name: 'Bestätigung erfassen' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Kanal' }).click()
  await page.getByRole('option', { name: 'Persönlich' }).click()
  return dialog
}

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
]) {
  test.describe(`Counter confirmation at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: true })

    test('customer name and confirmation replace the required note, and the timeline names the customer', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const bodies = await mockOrder(page, false)
      const dialog = await openDialogInPerson(page)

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
      await expect(page.getByTestId('estimate-derived-badge')).toContainText('Freigegeben')
      await expect(page.getByText('Der Kunde Maria Muster hat den Kostenvoranschlag (Version 1) am Gerät freigegeben')).toBeVisible()
      expect(bodies[0]).toMatchObject({ channel: 'IN_PERSON', customer_name: 'Maria Muster', customer_confirmed: true })
      expect(bodies[0]).not.toHaveProperty('note')
      await page.getByText('Der Kunde Maria Muster hat den Kostenvoranschlag').scrollIntoViewIfNeeded()
      await testInfo.attach(`counter-proof-timeline-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
}

test.describe('Counter confirmation edge states', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('without the customer proof the note stays required', async ({ page }, testInfo) => {
    await mockOrder(page, false)
    const dialog = await openDialogInPerson(page)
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

  test('a refusal from the server shows its message and keeps the dialog open', async ({ page }, testInfo) => {
    const bodies = await mockOrder(page, true)
    const dialog = await openDialogInPerson(page)
    await dialog.getByLabel('Name des Kunden').fill('Maria Muster')
    await dialog.getByRole('checkbox').click()
    await dialog.getByRole('button', { name: 'Bestätigung speichern' }).click()

    await expect(dialog.getByRole('alert')).toContainText('Name und Bestätigung des Kunden gehören zusammen.')
    expect(bodies).toHaveLength(1)
    await dialog.getByRole('alert').scrollIntoViewIfNeeded()
    await testInfo.attach('counter-proof-server-refusal-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
