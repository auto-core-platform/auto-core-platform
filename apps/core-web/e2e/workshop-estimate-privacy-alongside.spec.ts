import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEstimateSignatureReads } from './utils/workshop-order-page-mocks'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2736: the KVA send dialog offers "DSGVO am Tablet mitsenden" when the customer has no current declaration.
 * Sending creates two own requests to the same tablet: first the KVA folder, then the privacy declaration.
 */

const ORDER_ID = 'order-est-privacy'
const VERSION_ID = 'v1'
const TABLET_ID = '22222222-2222-4222-8222-222222222222'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const PRIVACY = deWorkshop.estimateSend.privacy
const VIEWPORTS = [
  { width: 375, height: 900 },
  { width: 1280, height: 900 },
] as const

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockPage(page: Page, privacyState: Record<string, unknown>, log: string[], bodies: unknown[]) {
  const customer = createMockCustomer()
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0816', status: 'INTAKE' })
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  await mockEstimateSignatureReads(page)
  for (const [path, body] of [
    ['/api/finance/settings', {}],
    ['/api/saved-views', []],
    [`/api/workshop/orders/${ORDER_ID}/check-in`, null],
    ['/api/settings/catalog-providers', []],
    [/\/api\/tyre-sets\/by-vehicle\/.*/, []],
    [/\/api\/vehicles\/veh-123(\?.*)?$/, {}],
    [`/api/workshop/orders/${ORDER_ID}/mechanic-findings`, { data: [] }],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    [`/api/workshop/orders/${ORDER_ID}/communications`, { data: [] }],
  ] as Array<[string | RegExp, unknown]>) {
    await route(path, (r) => r.fulfill(json(body)))
  }
  await route('/api/me/sites', (r) => r.fulfill(json([{ id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: LE_ID, legalEntityName: 'Demo GmbH' }])))
  await route(`/api/workshop/orders/${ORDER_ID}`, (r) => r.fulfill(json(order)))
  await route(`/api/workshop/orders/${ORDER_ID}/estimates`, (r) =>
    r.fulfill(
      json({
        data: [
          {
            id: 'est-privacy-1',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0816',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [{ id: VERSION_ID, version: 1, status: 'DRAFT', sent_at: null, sent_channel: null, valid_from: null, valid_until: null, total_net: null, total_tax: null, total_gross: null, snapshot_sha256: null, legal_text_version: null, retain_until: null, legal_hold: false, pdf_generated_at: null, pdf_generation_error: null }],
            overrun_warning: null,
            send_enabled: true,
            overrun_threshold_pct: '15.00',
          },
        ],
      }),
    ),
  )
  await route(`/api/customers/${customer.id}`, (r) => r.fulfill(json({ ...customer, contact_email_ok: true })))
  await route(`/api/workshop/estimates/${VERSION_ID}/signature-options`, (r) =>
    r.fulfill(json({ connection: 'READY', tablets: [{ id: TABLET_ID, name: 'Tablet Annahme', active: true, type: 'CLIENT' }], tabletsUnavailable: false, defaultClientId: TABLET_ID, customerHasEmail: true, legalEntityId: LE_ID })),
  )
  // Sending with autosign creates the KVA signature request on the server as part of the send.
  await route(new RegExp(`/api/workshop/estimates/${VERSION_ID}/send(\\?.*)?$`), async (r) => {
    log.push('kva')
    bodies.push(r.request().postDataJSON())
    return r.fulfill(json({ id: VERSION_ID }))
  })
  await route(new RegExp(`/api/customers/${customer.id}/privacy-declarations/signature-requests`), async (r) => {
    log.push('privacy')
    bodies.push(r.request().postDataJSON())
    return r.fulfill(json({ id: 'req-privacy', status: 'SENT', channel: 'TABLET' }, 201))
  })
  await route(new RegExp(`/api/customers/${customer.id}/privacy-declarations$`), (r) =>
    r.fulfill(json({ controllers: [{ controllerLegalEntityId: LE_ID, controllerName: 'Demo GmbH', customerType: 'PRIVATE', receipts: [], requests: [], ...privacyState }] })),
  )
  await route(new RegExp(`/api/customers/${customer.id}/privacy-declarations/signature-options`), (r) =>
    r.fulfill(json({ connection: 'READY', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true })),
  )
}

test.describe('KVA send dialog: DSGVO am Tablet mitsenden (AUT-2736)', () => {
  const NO_DECLARATION = { currentVersion: { templateVersionId: '44444444-4444-4444-8444-444444444444', versionNumber: 1, noticeTextVersion: 'v1' }, newVersionOpen: false }

  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: checked → two own requests to the same tablet, KVA first`, async ({ page }, testInfo) => {
      const log: string[] = []
      const bodies: Array<Record<string, unknown>> = []
      await page.setViewportSize(viewport)
      await mockPage(page, NO_DECLARATION, log, bodies)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      await page.getByRole('button', { name: 'An Kunden senden' }).click()
      const dialog = page.getByRole('dialog')
      const hint = dialog.getByTestId('send-privacy-hint')
      await expect(hint).toContainText(PRIVACY.notice)
      // Anti-criterion: nothing is pre-selected.
      const box = dialog.getByRole('checkbox', { name: PRIVACY.label })
      await expect(box).not.toBeChecked()
      await box.check()
      await testInfo.attach(`kva-send-privacy-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: deWorkshop.estimateSend.autosign.TABLET }).click()
      await expect.poll(() => log).toEqual(['kva', 'privacy'])
      expect(bodies[1]).toMatchObject({ controllerLegalEntityId: LE_ID, channel: 'TABLET', clientId: TABLET_ID, workshopOrderId: ORDER_ID })
      expect(bodies[0]).toMatchObject({ signature: { channel: 'TABLET', clientId: TABLET_ID } })
      await expect(page.getByText(PRIVACY.sent)).toBeVisible()
      await testInfo.attach(`kva-send-privacy-sent-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('unchecked → only the KVA request; a current declaration → no hint', async ({ page }) => {
    const log: string[] = []
    await mockPage(page, NO_DECLARATION, log, [])
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByRole('button', { name: 'An Kunden senden' }).click()
    await page.getByRole('dialog').getByRole('button', { name: deWorkshop.estimateSend.autosign.TABLET }).click()
    await expect.poll(() => log).toEqual(['kva'])

    const current = await page.context().newPage()
    await mockPage(current, { ...NO_DECLARATION, receipts: [{ id: 'r1', templateVersionId: NO_DECLARATION.currentVersion.templateVersionId, versionNumber: 1, noticeTextVersion: 'v1', language: 'de', suppliedAt: '2026-10-10T09:30:00.000Z', deliveryChannel: 'TABLET', signatureRequestId: null, fields: [] }] }, [], [])
    await new AutoCorePage(current, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await current.getByRole('button', { name: 'An Kunden senden' }).click()
    await expect(current.getByRole('dialog').getByRole('button', { name: deWorkshop.estimateSend.autosign.TABLET })).toBeVisible()
    await expect(current.getByTestId('send-privacy-hint')).toHaveCount(0)
  })
})
