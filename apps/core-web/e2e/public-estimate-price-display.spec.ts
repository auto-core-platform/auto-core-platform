import { test, expect } from '@playwright/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

const TOKEN = 'B'.repeat(43)

function view(priceDisplay: 'GROSS' | 'NET') {
  const base = createMockPublicEstimateView()
  return createMockPublicEstimateView({
    document: { ...base.document, estimate_number: 'KV-2026-1915', price_display: priceDisplay },
    customer: { ...base.customer, type: priceDisplay === 'GROSS' ? 'PRIVATE' : 'BUSINESS' },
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
  })
}

for (const [display, label] of [['GROSS', 'private'], ['NET', 'business']] as const) {
  test(`approval link line price display ${display} (${label}) at 375px`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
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
