import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

const ORDER_ID = 'order-est-preview'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const PREVIEW = /\/api\/workshop\/estimates\/v1\/preview(\?.*)?$/
/** Shaped like the API output: customer view of the draft with the watermark on top (the real markup is covered by the API layout spec). */
const PREVIEW_HTML = `<!doctype html><html lang="de-AT"><head><meta charset="utf-8"><style>
html,body{background:#fff;font-family:sans-serif;color:#111;margin:0;padding:24px}
.draft-watermark{position:fixed;top:40%;left:0;right:0;text-align:center;transform:rotate(-30deg);font-size:96px;font-weight:700;color:rgba(160,160,160,.35)}
table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}
</style></head><body><div class="draft-watermark" aria-hidden="true">ENTWURF</div>
<h1>Kostenvoranschlag</h1><p>KV-2026-0005 · Version 1</p>
<table><tr><th>Position</th><th>Menge</th><th>Preis</th></tr>
<tr><td>Arbeitszeit Bremsenservice</td><td>1,5</td><td>€ 114,00 netto</td></tr>
<tr><td>Bremsbeläge vorne</td><td>1</td><td>€ 62,00 netto</td></tr></table>
<p><strong>Gesamt brutto: € 211,20</strong></p></body></html>`

function draftEstimate() {
  return {
    id: 'est-preview-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0005',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: 'v1',
        version: 1,
        status: 'DRAFT',
        sent_at: null,
        valid_from: null,
        valid_until: null,
        total_net: null,
        total_tax: null,
        total_gross: null,
        snapshot_sha256: null,
        legal_text_version: null,
        retain_until: null,
        legal_hold: false,
        pdf_generated_at: null,
        pdf_generation_error: null,
      },
    ],
    overrun_warning: null,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

/** Reads of the order page that are not part of this flow get an empty answer, so a real error stands out. */
const UNRELATED_READS = [
  /\/api\/workshop-orders\/inspection-device-sources/,
  /\/api\/workshop\/orders\/[^/]+\/mechanic-findings/,
  /\/api\/finance\/settings/,
  /\/api\/vehicles\/[^/]+\/inspection-records/,
  /\/api\/tyre-sets\/by-vehicle\//,
  /\/api\/saved-views/,
  /\/api\/vehicles\/[^/]+(\?.*)?$/,
]

async function mockUnrelatedReads(page: Page) {
  for (const matcher of UNRELATED_READS) {
    await page.route(matcher, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
    })
  }
}

/** Mocks the order and its draft estimate, and records every write the page tries. */
async function mockDraftOrder(page: Page) {
  const writes: string[] = []
  await mockUnrelatedReads(page)
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0777', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [draftEstimate()] }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
  })
  await page.route(/\/api\/workshop\/estimates\/v1(\?.*)?$/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...draftEstimate().versions[0] }) })
  })
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/workshop/')) writes.push(`${request.method()} ${request.url()}`)
  })
  return writes
}

test.describe('Workshop order: Kostenvoranschlag Vorschau am Entwurf', () => {
  test('advisor previews the draft before sending and nothing is written', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    const writes = await mockDraftOrder(page)
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failedResponses: string[] = []
    // The flow is the estimate card and its preview. Unrelated order-page reads that this spec leaves unmocked
    // (the dev proxy answers 502) are not part of it.
    const inFlow = (url: string) => /\/api\/workshop\/(estimates\/|orders\/[^/]+\/estimates)/.test(url)
    page.on('console', (message) => {
      if (message.type() === 'error' && (inFlow(message.location().url) || !message.text().startsWith('Failed to load resource'))) {
        consoleErrors.push(message.text())
      }
    })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400 && inFlow(response.url())) failedResponses.push(`${response.status()} ${response.url()}`)
    })
    let previewRequests = 0
    await page.route(PREVIEW, async (route) => {
      previewRequests += 1
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ html: PREVIEW_HTML }) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    const row = page.getByTestId('estimate-version-1')
    await expect(row).toContainText('Entwurf')
    await expect(row.getByRole('button', { name: 'An Kunden senden' })).toBeVisible()

    await row.getByRole('button', { name: 'Vorschau' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Vorschau · Version 1' })).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Vorschau · Version 1' })).toBeInViewport()
    const frame = dialog.getByTestId('estimate-preview-frame')
    await expect(frame).toBeVisible()
    await expect(frame).toHaveAttribute('sandbox', '')
    await expect(page.frameLocator('[data-testid="estimate-preview-frame"]').getByText('ENTWURF')).toBeVisible()
    await expect(page.frameLocator('[data-testid="estimate-preview-frame"]').getByText('Bremsbeläge vorne')).toBeVisible()
    expect(previewRequests).toBe(1)
    await testInfo.attach('estimate-draft-preview-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Closing leaves the draft as it was: still a draft, still sendable, no write request.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(row).toContainText('Entwurf')
    await expect(row.getByRole('button', { name: 'An Kunden senden' })).toBeEnabled()
    expect(writes).toEqual([])
    expect({ consoleErrors, pageErrors, failedResponses }).toEqual({ consoleErrors: [], pageErrors: [], failedResponses: [] })
  })

  test('shows the preview at phone width with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const corePage = new AutoCorePage(page, 'Order')
    await mockDraftOrder(page)
    await page.route(PREVIEW, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ html: PREVIEW_HTML }) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    const button = page.getByTestId('estimate-version-1').getByRole('button', { name: 'Vorschau' })
    await expect(button).toBeVisible()
    const box = await button.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await button.click()

    await expect(page.getByTestId('estimate-preview-frame')).toBeVisible()
    await expect(page.frameLocator('[data-testid="estimate-preview-frame"]').getByText('ENTWURF')).toBeVisible()
    await testInfo.attach('estimate-draft-preview-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('shows an error when the preview cannot be rendered', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    const writes = await mockDraftOrder(page)
    await page.route(PREVIEW, async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'ESTIMATE_NO_LINES', message: 'The estimate needs at least one labor or parts line.' }),
      })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByTestId('estimate-version-1').getByRole('button', { name: 'Vorschau' }).click()

    const error = page.getByTestId('estimate-preview-error')
    await expect(error).toBeVisible()
    await expect(page.getByTestId('estimate-preview-frame')).toHaveCount(0)
    await testInfo.attach('estimate-draft-preview-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(writes).toEqual([])
  })
})
