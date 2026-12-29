import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEstimateSignatureReads } from './utils/workshop-order-page-mocks'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { createMockCustomerDetailResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { framedPdf } from './utils/preview-frame'
import { previewPdf } from './utils/preview-pdf'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'

const ORDER_ID = 'order-est-preview'
const CUSTOMER_ID = 'cust-123'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const PREVIEW = /\/api\/workshop\/estimates\/v1\/preview(\?.*)?$/
const PREVIEW_PDF = previewPdf([['ENTWURF', 'Kostenvoranschlag KV-2026-0005', 'Oelwechsel'], ['Seite 2']])
const framedSource = (page: Page) => framedPdf(page.getByTestId('estimate-preview-frame'))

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
  await mockEstimateSignatureReads(page)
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

/** The customer the order's send dialog and the customer page read (generic mock data). */
async function mockCustomer(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockCustomerDetailResponse({ id: CUSTOMER_ID })) })
  })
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
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: PREVIEW_PDF })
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
    expect(await framedSource(page)).toContain('ENTWURF')
    expect(await framedSource(page)).toContain('Oelwechsel')
    await expect(dialog.getByRole('button', { name: 'In neuem Tab öffnen' })).toBeVisible()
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
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: PREVIEW_PDF })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    const button = page.getByTestId('estimate-version-1').getByRole('button', { name: 'Vorschau' })
    await expect(button).toBeVisible()
    const box = await button.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await button.click()

    await expect(page.getByTestId('estimate-preview-frame')).toBeVisible()
    expect(await framedSource(page)).toContain('ENTWURF')
    await expect.poll(async () => Math.round((await page.getByRole('button', { name: 'In neuem Tab öffnen' }).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('estimate-draft-preview-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-4774 DE 375px: a named line without a price opens its closed task and focuses the price field', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const corePage = new AutoCorePage(page, 'Order')
    const writes = await mockDraftOrder(page)
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0777',
      status: 'INTAKE',
      tasks: [
        {
          id: 'TASK-BRAKES',
          title: 'Bremsen',
          done: false,
          status: 'NOT_STARTED',
          mechanicNotes: '',
          lineItems: [{ id: 'line-brake', type: 'LABOR', itemNo: 'LAB-BRAKE', description: 'Bremsentest', qty: 1, unitPrice: 0 }],
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      const estimate = {
        ...draftEstimate(),
        customer_send_blockers: [{ code: 'ZERO_UNIT_PRICE', source_line_id: 'line-brake', item_no: 'LAB-BRAKE', description: 'Bremsentest' }],
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [estimate] }) })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    const price = page.locator('[data-line-item-id="line-brake"] [data-line-price] input')
    await expect(price).toBeHidden()

    const entry = page.getByRole('link', { name: 'Preis fehlt: Bremsentest' })
    await expect.poll(async () => Math.round((await entry.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await entry.click()

    await expect(price).toBeFocused()
    await expect(price).toBeInViewport()
    expect(await pageOverflow(page)).toBe(0)
    expect(writes).toEqual([])
    await testInfo.attach('aut-4774-estimate-blocker-jump-price-de-375', { body: await page.screenshot(), contentType: 'image/png' })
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

  // AUT-2461: an incomplete customer address does not block the internal preview; the gaps show as placeholders.
  test('AUT-2461 DE 375px: preview of a draft with an incomplete address shows placeholders and the watermark', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const corePage = new AutoCorePage(page, 'Order')
    const writes = await mockDraftOrder(page)
    const incomplete = previewPdf([['ENTWURF', 'Jane Doe', '[fehlt]', '[fehlt] Graz']])
    await page.route(PREVIEW, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: incomplete })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByTestId('estimate-version-1').getByRole('button', { name: 'Vorschau' }).click()

    expect(await framedSource(page)).toContain('ENTWURF')
    expect(await framedSource(page)).toContain('[fehlt]')
    await expect(page.getByTestId('estimate-preview-error')).toHaveCount(0)
    await testInfo.attach('aut-2461-estimate-preview-placeholders-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(writes).toEqual([])
  })

  // AUT-2461: sending is still refused; the dialog names the missing fields and links to the customer.
  for (const [language, width, copy] of [
    ['de', 375, { send: 'Drucken und aushändigen', message: 'Kundendaten unvollständig: Straße, PLZ, Ort', link: 'Adresse ergänzen' }],
    ['en', 1280, { send: 'Print and hand over', message: 'Customer data incomplete: Street, ZIP, City', link: 'Add address' }],
  ] as const) {
    test(`AUT-2461 ${language.toUpperCase()} ${width}px: refused estimate send names the missing fields and links to the customer`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
      if (language === 'en') await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
      const corePage = new AutoCorePage(page, 'Order')
      const writes = await mockDraftOrder(page)
      await page.route(/\/api\/workshop\/estimates\/v1\/send(\?.*)?$/, async (route) => {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 422,
            error: 'Unprocessable Entity',
            code: 'ESTIMATE_CUSTOMER_INCOMPLETE',
            message: 'Customer details are incomplete for the estimate.',
            missingFields: ['address_street', 'address_zip', 'address_city'],
            customerId: CUSTOMER_ID,
          }),
        })
      })

      await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
      await page.getByTestId('estimate-version-1').getByRole('button', { name: language === 'de' ? 'An Kunden senden' : 'Send to customer' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: copy.send }).click()

      await expect(dialog.getByText(copy.message)).toBeVisible()
      await expect(dialog).not.toContainText('address_')
      const link = dialog.getByRole('link', { name: copy.link })
      await expect(link).toHaveAttribute('href', /^\/customers\/[^/]+$/)
      if (width === 375) {
        // The shared dialog close icon is not part of this change; the alert link and the actions are.
        expect(await controlsShorterThan44(dialog.getByRole('alert'))).toEqual([])
        for (const name of ['Abbrechen', 'Per E-Mail senden', copy.send]) {
          expect((await dialog.getByRole('button', { name }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
        }
      }
      expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`aut-2461-estimate-send-customer-incomplete-${language}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(writes.filter((write) => write.includes('/send'))).toHaveLength(1)
    })
  }
  // AUT-2532: the link of the refusal opens the customer; a complete address sends without any error.
  test('AUT-2532 DE 1280px: the refusal link opens the customer', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const corePage = new AutoCorePage(page, 'Order')
    await mockDraftOrder(page)
    await mockCustomer(page)
    await page.route(/\/api\/workshop\/estimates\/v1\/send(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 422,
          code: 'ESTIMATE_CUSTOMER_INCOMPLETE',
          message: 'incomplete',
          missingFields: ['address_street', 'address_zip', 'address_city'],
          customerId: CUSTOMER_ID,
        }),
      })
    })
    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByTestId('estimate-version-1').getByRole('button', { name: 'An Kunden senden' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Drucken und aushändigen' }).click()
    await dialog.getByRole('link', { name: 'Adresse ergänzen' }).click()
    await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_ID}$`))
    await expect(page.getByRole('heading', { level: 1, name: 'John Doe' })).toBeVisible()
    await testInfo.attach('aut-2532-estimate-incomplete-link-opens-customer-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2532 DE 1280px: a complete address shows no incomplete-customer error', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const corePage = new AutoCorePage(page, 'Order')
    // The estimate calls of this flow must all succeed (unrelated order-page reads are not part of it).
    const failedEstimateCalls: string[] = []
    page.on('response', (response) => {
      if (response.status() >= 400 && response.url().includes('/api/workshop/estimates/')) failedEstimateCalls.push(`${response.status()} ${response.url()}`)
    })
    await mockDraftOrder(page)
    await mockCustomer(page)
    // After the send the list answers with the SENT version, like the real refetch.
    let sent = false
    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      const estimate = draftEstimate()
      if (sent) estimate.versions[0] = { ...estimate.versions[0], status: 'SENT', sent_at: '2026-10-10T09:00:00.000Z' }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [estimate] }) })
    })
    // The hand-over downloads the customer PDF.
    await page.route(/\/api\/workshop\/estimates\/v1\/pdf(\?.*)?$/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' })
    })
    await page.route(/\/api\/workshop\/estimates\/v1\/send(\?.*)?$/, async (route) => {
      sent = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...draftEstimate().versions[0], status: 'SENT' }) })
    })
    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    const version = page.getByTestId('estimate-version-1')
    await expect(version).toContainText('Noch nicht gesendet')
    await version.getByRole('button', { name: 'An Kunden senden' }).click()
    const dialog = page.getByRole('dialog')
    const sendResponse = page.waitForResponse((response) => response.url().includes('/estimates/v1/send'))
    await dialog.getByRole('button', { name: 'Drucken und aushändigen' }).click()
    expect((await sendResponse).status()).toBe(200)
    await expect(dialog).toBeHidden()
    await expect(version).not.toContainText('Noch nicht gesendet')
    await expect(page.getByText('Kundendaten unvollständig')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Adresse ergänzen' })).toHaveCount(0)
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0)
    expect(failedEstimateCalls).toEqual([])
    await testInfo.attach('aut-2532-estimate-complete-address-no-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [1280, 375]) {
    test(`AUT-2625 DE ${width}px: a draft shows Entwurf once and the subline only says Noch nicht gesendet`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const corePage = new AutoCorePage(page, 'Order')
      await mockDraftOrder(page)
      await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
      const version = page.getByTestId('estimate-version-1')
      await expect(version).toContainText('Noch nicht gesendet')
      await expect(version).not.toContainText('Entwurf ·')
      await expect(page.getByText('Entwurf', { exact: true })).toHaveCount(1)
      await expect(version.getByText('Entwurf', { exact: true })).toHaveCount(1)
      await version.scrollIntoViewIfNeeded()
      await expect(version).toBeInViewport()
      await testInfo.attach(`aut-2625-estimate-draft-badge-once-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const { status, versionBadge } of [
    { status: 'SENT', versionBadge: 'Gesendet' },
    { status: 'APPROVED', versionBadge: 'Beauftragt' },
  ] as const) {
    test(`AUT-2625 DE 1280px: a ${status} estimate shows its status once and never Noch nicht gesendet`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      const corePage = new AutoCorePage(page, 'Order')
      await mockDraftOrder(page)
      await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
        const estimate = draftEstimate()
        estimate.versions[0] = { ...estimate.versions[0], status, sent_at: '2026-10-10T09:00:00.000Z' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [estimate] }) })
      })
      await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
      const version = page.getByTestId('estimate-version-1')
      await expect(version.getByText(versionBadge, { exact: true })).toHaveCount(1)
      await expect(page.getByText('Noch nicht gesendet')).toHaveCount(0)
      await expect(page.getByText('Entwurf', { exact: true })).toHaveCount(0)
      await version.scrollIntoViewIfNeeded()
      await expect(version).toBeInViewport()
      await testInfo.attach(`aut-2625-estimate-${status.toLowerCase()}-no-draft-subline-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
