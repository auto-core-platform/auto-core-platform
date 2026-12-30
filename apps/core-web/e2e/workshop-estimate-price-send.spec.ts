import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockEstimateSignatureReads } from './utils/workshop-order-page-mocks'
import { createMockCustomer } from './utils/mock-factories'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/** AUT-3874: change a price and send right away: the customer must get the new price, or nothing. */

const ORDER_ID = 'WS-AUT-3874'
const vehicle = { make: 'Skoda', model: 'Octavia' }
const line = { id: 'li-labor', type: 'LABOR', itemNo: 'LAB-1', description: 'Service', qty: 1, unitPrice: 100 }
const priceName = deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', 'Service')
const send = deWorkshop.estimateSend
const viewports = [
  { width: 1280, height: 900 },
  { width: 375, height: 800 },
]

interface SetupOptions {
  /** How long `PATCH …/line-items` takes, and how it ends. */
  saveDelayMs?: number
  saveStatus?: 200 | 500
  /** The stored total differs from the one on screen: the send is refused once. */
  refuseSendOnce?: boolean
  /** AUT-4775: other order lines, and what still blocks sending them. */
  orderLines?: () => unknown[]
  blockers?: () => unknown[]
}

const gross = (unitPrice: number) => (unitPrice * 1.2).toFixed(2)

async function setup(page: Page, options: SetupOptions = {}) {
  const workshop = new WorkshopPOM(page)
  const customer = { ...createMockCustomer(), id: 'CUST-1', contact_email_ok: true }
  const server = { unitPrice: 100, refuse: options.refuseSendOnce === true }
  const sends: Array<{ body: Record<string, unknown> | null; storedUnitPrice: number }> = []
  const order = () => ({
    ...workshop.orderPayload(ORDER_ID, vehicle, options.orderLines?.() ?? [{ ...line, unitPrice: server.unitPrice }]),
    status: 'IN_PROGRESS',
  })
  const version = () => ({
    id: 'v1', version: 1, status: sends.length && !server.refuse ? 'SENT' : 'DRAFT', sent_at: null, sent_channel: null,
    valid_from: null, valid_until: null, total_net: null, total_tax: null, total_gross: null, snapshot_sha256: null,
    legal_text_version: null, retain_until: null, legal_hold: false, pdf_generated_at: null, pdf_generation_error: null,
    approval: null,
  })
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const get = async (path: string | RegExp, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body())))

  await mockEstimateSignatureReads(page)
  await get('/api/workshop/resources', () => ({ mechanics: [], bays: [] }))
  await get('/api/me/sites', () => [])
  await get('/api/saved-views', () => [])
  await get('/api/settings/catalog-providers', () => [])
  await get(`/api/workshop/orders/${ORDER_ID}/check-in`, () => null)
  await get(`/api/workshop/orders/${ORDER_ID}/communications`, () => ({ data: [] }))
  await get(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`, () => ({ data: [] }))
  await get('/api/customers/CUST-1', () => customer)
  // Side panels of the order page that this flow does not exercise answer empty, so any real error stands out.
  await get('/api/finance/settings', () => ({}))
  await get(/\/api\/vehicles\/VEH-1(\?.*)?$/, () => ({}))
  await get(/\/api\/vehicles\/VEH-1\/(inspection-records|notices)(\?.*)?$/, () => [])
  await get(/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, () => [])
  await get('/api/workshop-orders/inspection-device-sources', () => [])
  await get(/\/api\/workshop-orders\/WS-AUT-3874\/(measurements|tyre-measurements(\/media)?)(\?.*)?$/, () => ({ data: [] }))
  await get(`/api/workshop/orders/${ORDER_ID}`, order)
  await get(`/api/workshop/orders/${ORDER_ID}/estimates`, () => ({
    data: [{
      id: 'est-1', workshop_order_id: ORDER_ID, estimate_number: 'KV-2026-0001', year: 2026,
      created_at: '2026-10-10T08:00:00.000Z', versions: [version()], overrun_warning: null, send_enabled: true,
      overrun_threshold_pct: '15.00', customer_send_blockers: options.blockers?.() ?? [], live_total_gross: gross(server.unitPrice),
      current_total_gross: null, deviation_pct: null, deviates: false,
    }],
  }))
  await get(/\/api\/workshop\/estimates\/v1(\?.*)?$/, () => ({
    ...version(), estimate_id: 'est-1',
    draft_preview: { lines: [{}], totals: { total_gross: gross(server.unitPrice) } },
  }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const body = route.request().postDataJSON() as { items: Array<{ unitPrice: number }> }
    await new Promise((resolve) => setTimeout(resolve, options.saveDelayMs ?? 0))
    if (options.saveStatus === 500) {
      await route.fulfill(json({ statusCode: 500, message: 'Internal server error' }, 500))
      return
    }
    server.unitPrice = body.items[0].unitPrice
    await route.fulfill(json(order()))
  })
  await page.route(/\/api\/workshop\/estimates\/v1\/send$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown> | null
    if (server.refuse) {
      server.refuse = false
      server.unitPrice = 250
      await route.fulfill(json({ statusCode: 409, code: 'ESTIMATE_TOTAL_CHANGED', message: 'changed' }, 409))
      return
    }
    sends.push({ body, storedUnitPrice: server.unitPrice })
    await route.fulfill(json(version()))
  })

  await workshop.gotoOrder(ORDER_ID)
  await workshop.openTask('General Inspection')
  return { sends, order, price: page.getByRole('textbox', { name: priceName }) }
}

const sendButton = (page: Page) => page.getByRole('button', { name: deWorkshop.estimateCard.sendToCustomer })

for (const viewport of viewports) {
  test.describe(`AUT-3874 price change and send (${viewport.width}px)`, () => {
    test.use({ viewport })

    test(`WHEN saving takes 2.5 s THEN the new price and its total are sent at ${viewport.width}px`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const { sends, price } = await setup(page, { saveDelayMs: 2500 })

      await price.fill('250')
      await sendButton(page).click()

      const dialog = page.getByRole('dialog')
      const email = dialog.getByRole('button', { name: send.sendEmail })
      await expect(dialog.getByText(send.blocked.saving)).toBeVisible()
      await expect(email).toBeDisabled()
      await expect(dialog.getByTestId('estimate-send-amount')).toHaveCount(0)
      await testInfo.attach(`estimate-price-send-saving-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await expect(dialog.getByTestId('estimate-send-amount')).toHaveText(/Version 1 · €\s300,00 brutto/)
      await expect(email).toBeEnabled()
      expect((await email.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`estimate-price-send-total-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await email.click()
      await expect(dialog).toHaveCount(0)
      expect(sends).toEqual([{ body: { notifyCustomerByEmail: true, expectedTotalGross: '300.00' }, storedUnitPrice: 250 }])
      expect(errors).toEqual([])
    })

    test(`WHEN saving fails THEN nothing is sent at ${viewport.width}px`, async ({ page }, testInfo) => {
      const { sends, price } = await setup(page, { saveDelayMs: 1000, saveStatus: 500 })

      await price.fill('250')
      await sendButton(page).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(send.blocked.invalidField)).toBeVisible()
      await expect(dialog.getByRole('button', { name: send.sendEmail })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: send.printHandOver })).toBeDisabled()
      await testInfo.attach(`estimate-price-send-save-failed-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: send.blocked.goToField }).click()
      await expect(dialog).toHaveCount(0)
      await expect(price).toBeFocused()
      expect(sends).toEqual([])

      // Typing the saved price again drops the refusal and unlocks sending.
      await price.fill('100')
      await price.press('Enter')
      await expect(sendButton(page)).toBeEnabled()
    })

    for (const [slug, value] of [['abc', 'abc'], ['decimals', '12,345'], ['negative', '-5']] as const) {
      test(`WHEN the price is ${value} THEN sending is locked with the reason at ${viewport.width}px`, async ({ page }, testInfo) => {
        const errors = collectFlowErrors(page)
        const { sends, price } = await setup(page)

        await price.fill(value)
        await price.press('Tab')

        await expect(sendButton(page)).toBeDisabled()
        await expect(sendButton(page)).toHaveAccessibleDescription(send.blocked.invalidField)
        const jump = page.getByRole('button', { name: send.blocked.goToField })
        expect((await jump.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        await jump.scrollIntoViewIfNeeded()
        await testInfo.attach(`estimate-price-send-invalid-${slug}-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

        await jump.click()
        await expect(price).toBeFocused()
        expect(sends).toEqual([])
        expect(errors).toEqual([])
      })
    }
  })
}

for (const [language, texts] of [['de', deWorkshop], ['en', enWorkshop]] as const) {
  test(`WHEN the stored total differs THEN the send is refused with its own message (${language})`, async ({ page }, testInfo) => {
    const { sends } = await setup(page, { refuseSendOnce: true })
    if (language === 'en') {
      await page.evaluate(([key]) => localStorage.setItem(key, 'en'), [UI_LANGUAGE_STORAGE_KEY])
      await page.reload()
    }

    await page.getByTestId('estimate-version-1').getByRole('button', { name: texts.estimateCard.sendToCustomer }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: texts.estimateSend.sendEmail }).click()

    await expect(dialog.getByRole('alert')).toContainText(texts.estimateSend.errors.ESTIMATE_TOTAL_CHANGED)
    await expect(dialog.getByTestId('estimate-send-amount')).toHaveText(language === 'de' ? /€\s300,00 brutto/ : /€\s?300[.,]00 gross/)
    await testInfo.attach(`estimate-price-send-total-changed-${language}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(sends).toEqual([])
  })
}

test.describe('AUT-4775 from a missing price to a sent estimate (375px)', () => {
  test.use({ viewport: { width: 375, height: 800 } })

  test('WHEN the line is marked free and the fitment confirmed THEN the estimate can be sent', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const tle = deWorkshop.taskLineEditor
    const test4775 = { free: false, checked: false }
    const lines = () => [
      { id: 'line-free', type: 'LABOR', itemNo: 'LAB-BRAKE', description: 'Bremsentest', qty: 1, unitPrice: 0, isFreeOfCharge: test4775.free },
      {
        id: 'line-part', type: 'PART', itemNo: 'BF-1', description: 'Bremsflüssigkeit', qty: 1, unitPrice: 20,
        fitmentNotes: 'ab Fahrgestellnummer 123',
        ...(test4775.checked ? { fitmentConfirmedAt: new Date().toISOString() } : {}),
      },
    ]
    const blocker = (code: string, id: string) => ({ code, source_line_id: id, item_no: id, description: id })
    const { sends, order } = await setup(page, {
      orderLines: lines,
      blockers: () => [
        ...(test4775.free ? [] : [blocker('ZERO_UNIT_PRICE', 'line-free')]),
        ...(test4775.checked ? [] : [blocker('CLAIMED_FITMENT', 'line-part')]),
      ],
    })
    const lineRoute = (path: string, change: () => void) =>
      page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items/${path}`), (route) => {
        change()
        return route.fulfill({ json: order() })
      })
    await lineRoute('line-free/free-of-charge', () => {
      test4775.free = true
    })
    await lineRoute('line-part/fitment-check', () => {
      test4775.checked = true
    })
    await expect(page.getByText(tle.noPrice)).toBeVisible()
    await expect(sendButton(page)).toBeDisabled()

    await page.getByRole('button', { name: tle.lineMenu.replace('{{name}}', 'Bremsentest') }).click()
    await page.getByRole('menuitem', { name: tle.markFree, exact: true }).click()
    await expect(page.getByTestId('line-net-line-free')).toHaveText(tle.lineFree)

    const confirm = page.getByRole('button', { name: tle.confirmFitmentAria.replace('{{name}}', 'Bremsflüssigkeit') })
    await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await confirm.click()
    await expect(confirm).toHaveCount(0)

    await expect(sendButton(page)).toBeEnabled()
    await page.getByTestId('line-net-line-free').scrollIntoViewIfNeeded()
    await testInfo.attach('workshop-line-free-and-fitment-checked-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await sendButton(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: send.sendEmail }).click()
    await expect(dialog).toHaveCount(0)
    expect(sends).toHaveLength(1)
    expect(errors).toEqual([])
  })
})
