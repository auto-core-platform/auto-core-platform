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
      expect(text).toMatch(/1,5 (Std\.|h)/)
      expect(text).not.toContain('95,00')
      expect(text).not.toMatch(/brutto|gross/i)
    } else {
      expect(text).toMatch(/1,5 (Std\.|h) × .*95,00.*(netto|net)/i)
      expect(text).toContain('142,50')
    }
    expect(errors).toEqual([])
    await testInfo.attach(`approval-lines-${display.toLowerCase()}-375`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('approval link shows validity and free-of-charge notice once at 390px (AUT-1935)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const base = createMockPublicEstimateView()
  const body = createMockPublicEstimateView({
    document: { ...base.document, free_of_charge: true },
    legal: {
      ...base.legal,
      paragraphs: ['Die Erstellung dieses Kostenvoranschlags ist für Sie kostenlos.', 'Gültig bis 24.10.2026, 10:00 Uhr.'],
    },
  })
  await page.route('**/api/public/estimate-approvals/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/approve/${TOKEN}`)
  const legal = page.getByTestId('legal-paragraphs')
  await expect(legal).toBeVisible()
  await expect(page.getByText(/kostenlos/)).toHaveCount(1)
  await expect(page.getByText(/Gültig bis/)).toHaveCount(1)
  expect(errors).toEqual([])
  await legal.scrollIntoViewIfNeeded()
  await testInfo.attach('approval-notices-once-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})
