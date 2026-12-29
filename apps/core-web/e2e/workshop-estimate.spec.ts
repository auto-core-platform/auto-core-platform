import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEstimateSignatureReads } from './utils/workshop-order-page-mocks'
import { collectFlowErrors } from './helpers/flow-errors'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { openEstimateVersionMenu } from './utils/workshop-order-page'

const ORDER_ID = 'order-est-smoke'
const ESTIMATES = `/api/workshop/orders/${ORDER_ID}/estimates`
const REVISIONS = `/api/workshop/orders/${ORDER_ID}/estimates/revisions`
const VERSION_ACTION = /\/api\/workshop\/estimates\/([^/?]+)\/(send|pdf)(\?.*)?$/
const VERSION_DETAIL = /\/api\/workshop\/estimates\/([^/?]+)(\?.*)?$/
const PDF_BYTES = Buffer.from('%PDF-1.4 workshop estimate smoke fixture')
const CONTACT_CONFIRMATION = 'Der Kunde hat mir diese E-Mail-Adresse für die Auftragskommunikation mitgeteilt.'

type MockVersion = {
  id: string
  version: number
  status: 'DRAFT' | 'SENT' | 'SUPERSEDED'
  pdf_generated_at: string | null
  pdf_generation_error: string | null
  sent_channel?: 'EMAIL' | 'IN_PERSON'
}

type MockEstimateState = {
  versions: MockVersion[]
}

function versionSummary(version: MockVersion) {
  const sent = version.status !== 'DRAFT'
  return {
    id: version.id,
    version: version.version,
    status: version.status,
    sent_at: sent ? '2026-10-10T08:05:00.000Z' : null,
    sent_channel: sent ? (version.sent_channel ?? 'EMAIL') : null,
    valid_from: sent ? '2026-10-10T08:05:00.000Z' : null,
    valid_until: sent ? '2026-10-24T08:05:00.000Z' : null,
    total_net: sent ? '180.00' : null,
    total_tax: sent ? '36.00' : null,
    total_gross: sent ? '216.00' : null,
    snapshot_sha256: sent ? 'a'.repeat(64) : null,
    legal_text_version: sent ? 'kv-legal-de-v1' : null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: version.pdf_generated_at,
    pdf_generation_error: version.pdf_generation_error,
  }
}

function estimateResponse(state: MockEstimateState) {
  return {
    id: 'est-smoke-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0001',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: state.versions.map(versionSummary),
    overrun_warning: null,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

test.describe('Workshop order: Kostenvoranschlag', () => {
  test('advisor emails v1, hands over v2 at the counter in one step and sees both channels', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0555',
      status: 'IN_PROGRESS',
    })
    const customer = createMockCustomer()
    const customerState = { contact_email_ok: false }
    const state: MockEstimateState = { versions: [] }
    const flowErrors = collectFlowErrors(page)

    // Side panels of the order page that this flow does not exercise answer empty, so any real error stands out.
    const emptyPanels: Array<[string | RegExp, unknown]> = [
      ['/api/finance/settings', {}],
      ['/api/me/sites', []],
      ['/api/saved-views', []],
      [`/api/workshop/orders/${ORDER_ID}/check-in`, null],
      ['/api/settings/catalog-providers', []],
      [/\/api\/tyre-sets\/by-vehicle\/.*/, []],
      [/\/api\/vehicles\/veh-123(\?.*)?$/, {}],
      [/\/api\/vehicles\/veh-123\/(inspection-records|notices)(\?.*)?$/, []],
      ['/api/workshop-orders/inspection-device-sources', []],
      [/\/api\/workshop-orders\/order-est-smoke\/(measurements|tyre-measurements(\/media)?)(\?.*)?$/, { data: [] }],
      [`/api/workshop/orders/${ORDER_ID}/mechanic-findings`, { data: [] }],
      ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ]
    await mockEstimateSignatureReads(page)
    for (const [path, body] of emptyPanels) {
      await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
    })

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })

    await page.route(AutoCorePage.apiRouteMatcher(ESTIMATES), async (route) => {
      if (route.request().method() === 'POST') {
        state.versions = [{ id: 'v1', version: 1, status: 'DRAFT', pdf_generated_at: null, pdf_generation_error: null }]
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'est-smoke-1' }) })
        return
      }
      const data = state.versions.length > 0 ? [estimateResponse(state)] : []
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    })

    await page.route(AutoCorePage.apiRouteMatcher(REVISIONS), async (route) => {
      const number = state.versions.length + 1
      state.versions = [
        ...state.versions,
        { id: `v${number}`, version: number, status: 'DRAFT', pdf_generated_at: null, pdf_generation_error: null },
      ]
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(versionSummary(state.versions[state.versions.length - 1])),
      })
    })

    await page.route(VERSION_ACTION, async (route) => {
      const match = new URL(route.request().url()).pathname.match(VERSION_ACTION)
      const versionId = match?.[1] ?? ''
      const action = match?.[2] ?? ''
      if (action === 'send' && route.request().method() === 'POST') {
        const notifyByEmail = (route.request().postDataJSON() as { notifyCustomerByEmail?: boolean } | null)
          ?.notifyCustomerByEmail === true
        state.versions = state.versions.map((version) => {
          if (version.id === versionId) {
            return {
              ...version,
              status: 'SENT',
              sent_channel: notifyByEmail ? 'EMAIL' : 'IN_PERSON',
              pdf_generated_at: '2026-10-10T08:05:01.000Z',
            }
          }
          return version.status === 'SENT' ? { ...version, status: 'SUPERSEDED' } : version
        })
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: versionId }) })
        return
      }
      if (action === 'pdf' && route.request().method() === 'POST') {
        state.versions = state.versions.map((version) =>
          version.id === versionId ? { ...version, pdf_generation_error: null } : version,
        )
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'PDF is ready', enqueued: false }),
        })
        return
      }
      if (action === 'pdf') {
        await route.fulfill({
          status: 200,
          contentType: 'application/pdf',
          headers: { 'Content-Disposition': 'inline; filename="Kostenvoranschlag-KV-2026-0001-v2.pdf"' },
          body: PDF_BYTES,
        })
        return
      }
      await route.fallback()
    })

    await page.route(VERSION_DETAIL, async (route) => {
      const versionId = new URL(route.request().url()).pathname.split('/').pop() ?? ''
      const version = state.versions.find((candidate) => candidate.id === versionId)
      if (!version) {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...versionSummary(version), estimate_id: 'est-smoke-1' }),
      })
    })

    // The send dialog reads the customer's contact confirmation, and the advisor's confirmation is saved with PATCH.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { contact_email_ok?: boolean }
        customerState.contact_email_ok = body.contact_email_ok === true
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...customer, contact_email_ok: customerState.contact_email_ok }),
      })
    })

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)

    // 1. Create: a DRAFT version 1 appears.
    await page.getByRole('button', { name: 'Kostenvoranschlag erstellen' }).click()
    await expect(page.getByTestId('estimate-version-1')).toContainText('Entwurf')

    // 2. Send version 1: the advisor confirms the customer's address in the send dialog, then sends.
    await page.getByRole('button', { name: 'An Kunden senden' }).click()
    const sendDialog = page.getByRole('dialog')
    await sendDialog.getByRole('checkbox', { name: CONTACT_CONFIRMATION }).check()
    await expect(sendDialog.getByRole('button', { name: 'Drucken und aushändigen' })).toBeVisible()
    const dialogBox = await sendDialog.boundingBox()
    for (const name of ['Abbrechen', 'Per E-Mail senden', 'Drucken und aushändigen']) {
      const box = await sendDialog.getByRole('button', { name }).boundingBox()
      expect(box && dialogBox && box.x >= dialogBox.x && box.x + box.width <= dialogBox.x + dialogBox.width).toBe(true)
    }
    await testInfo.attach('estimate-send-dialog-two-ways-de', { body: await page.screenshot(), contentType: 'image/png' })
    await sendDialog.getByRole('button', { name: 'Per E-Mail senden' }).click()
    await expect(page.getByTestId('estimate-version-1')).toContainText('Gesendet')
    await expect(page.getByTestId('estimate-version-1')).toContainText('per E-Mail')

    // 3. Revise: version 2 is a DRAFT, and version 1 stays listed.
    await (await openEstimateVersionMenu(page, 1)).getByRole('menuitem', { name: 'Neue Version erstellen' }).click()
    await expect(page.getByTestId('estimate-version-2')).toContainText('Entwurf')
    await expect(page.getByTestId('estimate-version-1')).toContainText('Gesendet')

    // 4. Send version 2: the address is confirmed now, so the dialog asks nothing more. Version 1 is superseded.
    await page.getByRole('button', { name: 'An Kunden senden' }).click()
    const revisedDialog = page.getByRole('dialog')
    await expect(revisedDialog.getByRole('checkbox', { name: CONTACT_CONFIRMATION })).toHaveCount(0)
    // 5. Hand over at the counter: freezes version 2 and opens its PDF in the same step.
    const handOverDownload = page.waitForEvent('download')
    await revisedDialog.getByRole('button', { name: 'Drucken und aushändigen' }).click()
    expect((await handOverDownload).suggestedFilename()).toBe('kostenvoranschlag_kv_2026_0001_v2.pdf')
    await expect(page.getByTestId('estimate-version-1')).toContainText('Ersetzt')
    await expect(page.getByTestId('estimate-version-2')).toContainText('Gesendet')
    await expect(page.getByTestId('estimate-version-2')).toContainText('persönlich')
    await testInfo.attach('estimate-handed-over-channel-de', { body: await page.screenshot(), contentType: 'image/png' })

    // 6. The PDF stays downloadable from the card.
    const download = page.waitForEvent('download')
    await (await openEstimateVersionMenu(page, 2)).getByRole('menuitem', { name: 'PDF herunterladen' }).click()
    expect((await download).suggestedFilename()).toBe('kostenvoranschlag_kv_2026_0001_v2.pdf')

    // 7. A failed render shows a German message with a retry next to it, never the stored backend text.
    state.versions = state.versions.map((version) =>
      version.id === 'v2'
        ? { ...version, pdf_generated_at: null, pdf_generation_error: 'PDF generation failed. Please try again or contact support.' }
        : version,
    )
    await page.reload()
    const failedRow = page.getByTestId('estimate-version-2')
    await expect(failedRow.getByRole('alert')).toContainText('Das PDF konnte nicht erstellt werden. Bitte erneut versuchen.')
    await expect(failedRow).not.toContainText('PDF generation failed')
    await expect(page.locator('body')).not.toContainText('PDF_GENERATION_FAILED')
    await failedRow.scrollIntoViewIfNeeded()
    await expect(failedRow.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
    await testInfo.attach('estimate-pdf-error-retry-de', { body: await failedRow.screenshot(), contentType: 'image/png' })
    const retryDownload = page.waitForEvent('download')
    await failedRow.getByRole('button', { name: 'Erneut versuchen' }).click()
    expect((await retryDownload).suggestedFilename()).toBe('kostenvoranschlag_kv_2026_0001_v2.pdf')
    await expect(failedRow.getByRole('alert')).toHaveCount(0)

    // 8. Same failure in English at phone width: English text, no raw code.
    state.versions = state.versions.map((version) =>
      version.id === 'v2'
        ? { ...version, pdf_generated_at: null, pdf_generation_error: 'PDF generation failed. Please try again or contact support.' }
        : version,
    )
    await page.evaluate(([key]) => window.localStorage.setItem(key, 'en'), [UI_LANGUAGE_STORAGE_KEY])
    await page.setViewportSize({ width: 375, height: 800 })
    await page.reload()
    const failedRowEn = page.getByTestId('estimate-version-2')
    await failedRowEn.scrollIntoViewIfNeeded()
    await expect(failedRowEn.getByRole('alert')).toHaveText('The PDF could not be created. Please try again.')
    await expect(page.locator('body')).not.toContainText('PDF_GENERATION_FAILED')
    await testInfo.attach('estimate-pdf-error-retry-en-375', { body: await page.screenshot(), contentType: 'image/png' })

    // No console, page or API errors in the whole flow.
    expect(flowErrors).toEqual([])
  })
})
