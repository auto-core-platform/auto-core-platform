import { test, expect } from '@playwright/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

const TOKEN = 'C'.repeat(43)
const CAPTURE_ORDER = ['BRK-003', 'BP-1026-HEL', 'BRK-004']

function line(itemNo: string) {
  return {
    type: 'PART' as const,
    item_no: itemNo,
    description: `Position ${itemNo}`,
    quantity: '1',
    unit_price: '10.00',
    tax_rate: '20.00',
    net: '10.00',
    tax: '2.00',
    gross: '12.00',
  }
}

test('approval page lists lines in capture order without console or network errors (AUT-1934)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const base = createMockPublicEstimateView()
  const body = createMockPublicEstimateView({
    document: { ...base.document, estimate_number: 'KV-2026-1934' },
    lines: CAPTURE_ORDER.map(line),
    totals: { total_net: '30.00', total_tax: '6.00', total_gross: '36.00', tax_breakdown: [] },
  })
  await page.route('**/api/public/estimate-approvals/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto(`/approve/${TOKEN}`)

  const lines = page.getByRole('list', { name: /Positionen|Line items/i })
  await expect(lines).toBeVisible()
  const text = (await lines.innerText()).replace(/\s+/g, ' ')
  const positions = CAPTURE_ORDER.map((itemNo) => text.indexOf(`Position ${itemNo}`))
  expect(positions.every((index) => index >= 0)).toBe(true)
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
  expect(errors).toEqual([])
  await testInfo.attach('approval-line-order-capture-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
