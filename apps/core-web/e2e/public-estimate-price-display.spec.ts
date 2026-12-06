import { test, expect } from '@playwright/test'

const TOKEN = 'B'.repeat(43)

function view(priceDisplay: 'GROSS' | 'NET') {
  return {
    document: {
      estimate_number: 'KV-2026-1915',
      version: 1,
      issued_at: '2026-10-10T08:00:00.000Z',
      valid_from: '2026-10-10T08:00:00.000Z',
      valid_until: '2026-10-24T08:00:00.000Z',
      validity_days: 14,
      free_of_charge: false,
      price_display: priceDisplay,
    },
    seller: {
      name: 'Werkstatt Muster GmbH',
      address_street: 'Werkstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      country_iso: 'AT',
      vat_id: 'ATU00000000',
      tax_number: null,
    },
    customer: {
      type: priceDisplay === 'GROSS' ? 'PRIVATE' : 'BUSINESS',
      company_name: null,
      first_name: 'Max',
      last_name: 'Mustermann',
      address_street: 'Beispielweg 2',
      address_zip: '1020',
      address_city: 'Wien',
      address_country: 'AT',
      vat_id: null,
    },
    vehicle: { make: 'Skoda', model: 'Octavia', plate: 'W-1915-AT', vin: null, year: 2021 },
    order: { order_number: 'WO-2026-1915', odometer: 88000 },
    lines: [
      {
        type: 'LABOR',
        item_no: 'A1',
        description: 'Brake Disc Replacement',
        quantity: '1.5',
        unit_price: '95.00',
        tax_rate: '20.00',
        net: '142.50',
        tax: '28.50',
        gross: '171.00',
      },
    ],
    totals: { total_net: '142.50', total_tax: '28.50', total_gross: '171.00', tax_breakdown: [] },
    legal: { text_version: 'v1', text_sha256: 'abc', paragraphs: ['Dieser Kostenvoranschlag ist unverbindlich.'] },
    tyre_report: null,
  }
}

for (const [display, label] of [['GROSS', 'private'], ['NET', 'business']] as const) {
  test(`approval link line price display ${display} (${label}) at 375px`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/api/public/estimate-approvals/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view(display)) }),
    )
    await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(`/approve/${TOKEN}`)
    const lines = page.getByRole('list', { name: /Positionen|Line items/i })
    await expect(lines).toBeVisible()
    const text = (await lines.innerText()).replace(/\s+/g, ' ')
    if (display === 'GROSS') {
      expect(text).toContain('171,00')
      expect(text).not.toContain('95,00')
      expect(text).not.toMatch(/brutto|gross/i)
    } else {
      expect(text).toMatch(/1,5 × .*95,00.*(netto|net)/i)
      expect(text).toContain('142,50')
    }
    expect(errors).toEqual([])
    await testInfo.attach(`approval-lines-${display.toLowerCase()}-375`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
