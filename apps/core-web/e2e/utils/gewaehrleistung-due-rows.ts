/** Warranty-due list rows (API shape), shared by the dashboard card and widget specs (AUT-1782). */
export function mockGewaehrleistungDueRow(index: number) {
  return {
    id: `gw${index}`,
    sale_number: `VK-${index}`,
    vehicle_id: `v${index}`,
    customer_id: `c${index}`,
    handed_over_at: '2026-01-01',
    gewaehrleistung_ends_on: '2026-12-31',
    presumption_ends_on: null,
    gewaehrleistung_rule_version: null,
    vehicle: { id: `v${index}`, make: 'Example', model: 'Car', year: 2020, vin: null, plate: `GW-${100 + index}` },
    customer: { id: `c${index}`, first_name: null, last_name: `Gewaehr${index}`, company_name: null, email: null, phone: null },
    follow_up: null,
    work_order: null,
    phone_consent_allowed: true,
  }
}
