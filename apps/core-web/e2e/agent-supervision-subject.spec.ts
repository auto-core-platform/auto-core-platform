import { test, expect } from '@playwright/test'
import { agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/**
 * AUT-2790: every card names who or what is approved, what changes (old → new) and why,
 * without opening "Details anzeigen". The API is mocked with the shapes the real MCP path stores.
 */
const CUSTOMER = { id: '11111111-aaaa-4aaa-8aaa-111111111111', label: 'Stefan Pichler' }
const VEHICLE = { id: '22222222-bbbb-4bbb-8bbb-222222222222', label: 'Audi A4 · W 123 AB' }
const ORDER = { id: '33333333-cccc-4ccc-8ccc-333333333333', label: 'WO-2026-0101' }
const NO_CONTEXT = { customer: null, holder: null, vehicle: null, order: null, invoice: null, bay_name: null, customer_current: null }

const proposal = (id: string, actionType: string, payload: Record<string, unknown>, context: object, previewJson: object | null = null): ProposalFixture => ({
  ...agentProposal(id, { actionType, payload, order: null }),
  subject_context: { ...NO_CONTEXT, ...context },
  preview_json: previewJson,
}) as ProposalFixture

const PROPOSALS = [
  proposal('customer-update', 'customer.update', { customer_id: CUSTOMER.id, reason: 'Kunde hat am Telefon neue Nummer genannt', changes: { phone: '+43 660 1112233' } }, { customer: CUSTOMER, customer_current: { phone: '+43 660 1234567' } }),
  proposal('customer-create', 'customer.create', { fields: { first_name: 'Maria', last_name: 'Muster', email: 'maria@example.test', address: { street: 'Ring 1', zip: '1010', city: 'Wien' } } }, {}),
  proposal('vehicle-create', 'vehicle.create', { fields: { make: 'Skoda', model: 'Kodiaq', plate: 'W 24224 A', owner_customer_id: CUSTOMER.id } }, { holder: CUSTOMER }),
  proposal('vehicle-update', 'vehicle.update', { vehicle_id: VEHICLE.id, changes: { mileage_km: 120500 } }, { vehicle: VEHICLE }, { result: { diff: [{ field: 'mileage_km', before: '118000', after: '120500' }] } }),
  proposal('vehicle-notice', 'vehicle_notice.create', { vehicle_id: VEHICLE.id, type: 'WARNING', title: 'Bremse prüfen', body: 'Quietscht vorn links' }, { vehicle: VEHICLE }),
  proposal('booking', 'workshop.booking_package', { customer_id: CUSTOMER.id, vehicle_id: VEHICLE.id, bay_id: 'bay-2', scheduled_start_at: '2026-12-21T08:00:00.000Z', scheduled_end_at: '2026-12-21T10:00:00.000Z', reported_issue: 'Ölwechsel' }, { customer: CUSTOMER, vehicle: VEHICLE, bay_name: 'Bühne 2' }),
  proposal('invoice-draft', 'invoice.create_draft_from_workshop_order', { workshop_order_id: ORDER.id }, { order: ORDER }, { preview: { recipient: { customer_id: CUSTOMER.id, name: CUSTOMER.label }, totals: { net: '167.10', vat: '33.42', gross: '200.52' } } }),
  proposal('refund', 'payment.refund_customer', { customer_id: CUSTOMER.id, amount_cents: 4500, reason: 'Doppelt bezahlte Rechnung' }, { customer: CUSTOMER }),
]

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

for (const width of [1440, 768, 390]) {
  test(`WHEN eight proposal types are pending at ${width}px THEN each card names the subject, old → new and the reason without UUIDs`, async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    const errors = watchErrors(page)
    await openSupervision(page, PROPOSALS)

    const card = (id: string) => page.getByTestId(`proposal-card-${id}`)
    await expect(card('customer-update')).toBeVisible()
    await expect(card('customer-update').getByTestId('subject-link-customer-customer-update')).toHaveText(/Stefan Pichler/)
    await expect(card('customer-update').getByTestId('subject-change-phone-customer-update')).toContainText('+43 660 1234567 → +43 660 1112233')
    await expect(card('customer-update').getByTestId('subject-reason-customer-update')).toContainText('Kunde hat am Telefon neue Nummer genannt')
    await expect(card('customer-create').getByTestId('subject-change-first_name-customer-create')).toContainText('Maria')
    await expect(card('vehicle-create').getByTestId('subject-change-owner_customer_id-vehicle-create')).toContainText('Stefan Pichler')
    await expect(card('vehicle-update').getByTestId('subject-link-vehicle-vehicle-update')).toContainText('W 123 AB')
    await expect(card('vehicle-update').getByTestId('subject-change-mileage_km-vehicle-update')).toContainText('118.000 km → 120.500 km')
    await expect(card('vehicle-notice').getByTestId('subject-fact-title-vehicle-notice')).toContainText('Bremse prüfen')
    await expect(card('booking').getByTestId('subject-fact-when-booking')).toContainText('09:00–11:00')
    await expect(card('booking').getByTestId('subject-fact-bay-booking')).toContainText('Bühne 2')
    await expect(card('booking').getByTestId('subject-fact-issue-booking')).toContainText('Ölwechsel')
    await expect(card('invoice-draft').getByTestId('subject-link-order-invoice-draft')).toContainText('WO-2026-0101')
    await expect(card('invoice-draft').getByTestId('subject-fact-sum-invoice-draft')).toContainText('200,52')
    await expect(card('refund').getByTestId('subject-reason-refund')).toContainText('Doppelt bezahlte Rechnung')

    for (const { id } of PROPOSALS) {
      expect(await card(id).innerText(), `UUID on card ${id}`).not.toMatch(UUID)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

    await testInfo.attach(`agent-proposal-subjects-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}
