import { test, expect, type Locator, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { heightOf } from './utils/height-of'
import { expectPaletteActions } from './utils/palette'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { openDocumentsMenu } from './utils/workshop-order-page'

/** AUT-3907: the customer copy of the completed check-in, printed or mailed from the "Belege" of the work order. */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-check-in-protocol'
const ORDER_NUMBER = 'WO-2026-9001'
const EMAIL = 'pilot.customer@example.com'
const de = deWorkshop.checkIn.protocol
const PROTOCOL_PATH = `/api/workshop/orders/${ORDER_ID}/check-in/protocol`
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 900 },
]

interface Scenario {
  completed?: boolean
  email?: string | null
  confirmed?: boolean
  sendStatus?: number
}

async function openOrder(page: Page, scenario: Scenario = {}) {
  const { completed = true, email = EMAIL, confirmed = true, sendStatus = 200 } = scenario
  await mockWorkshopOrderDetail(page, {
    id: ORDER_ID,
    orderNumber: ORDER_NUMBER,
    status: 'INTAKE',
    tasks: [],
    checkIn: { id: 'ci-1', workshop_order_id: ORDER_ID, status: completed ? 'COMPLETED' : 'DRAFT' },
  })
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: ORDER_NUMBER,
    status: 'INTAKE',
    tasks: [],
    customer: createMockCustomer({ first_name: 'Pilot', last_name: 'Customer', email, contact_email_ok: confirmed }),
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (route) => route.fulfill({ status: 200, json: { data: [] } }))
  const calls: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`${PROTOCOL_PATH}/pdf`), (route) => {
    calls.push('pdf')
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4\n%%EOF') })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${PROTOCOL_PATH}/email`), (route) => {
    calls.push('email')
    return sendStatus === 200
      ? route.fulfill({ status: 200, json: { sentTo: EMAIL } })
      : route.fulfill({ status: sendStatus, json: { code: 'CHECK_IN_PROTOCOL_EMAIL_NOT_DELIVERED', message: 'not delivered' } })
  })
  const errors = trackErrors(
    page,
    sendStatus === 200 ? undefined : { status: sendStatus, urlSuffix: `${PROTOCOL_PATH}/email` },
  )
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
  return { calls, errors }
}

/** Opens "Belege" and returns the two entries of the protocol. */
async function openProtocolEntries(page: Page, copy: typeof de = de, label?: string) {
  const menu = await openDocumentsMenu(page, label)
  const entry = (name: string) => menu.getByRole('menuitem', { name: `${copy.title}: ${name}` })
  return { print: entry(copy.print), email: entry(copy.email) }
}

async function expectTouchTargets(page: Page, entries: Locator[]) {
  for (const entry of entries) await expect.poll(heightOf(entry)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test.describe('AUT-3907: check-in protocol for the customer', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the check-in is completed THEN "Belege" prints it and mails it after a confirmation (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const { calls, errors } = await openOrder(page)
      const entries = await openProtocolEntries(page)
      await expectTouchTargets(page, [entries.print, entries.email])
      await expect(entries.email).toBeEnabled()
      await testInfo.attach(`check-in-protocol-ready-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await entries.print.click()
      const frame = page.locator('#print-pdf-frame')
      await expect(frame).toHaveAttribute('src', /^blob:/)
      // Headless Chromium has no PDF viewer and may report the print frame's own blob as a failed request.
      const printFrameFailure = `requestfailed: ${await frame.getAttribute('src')}`
      expect(calls).toEqual(['pdf'])

      await (await openProtocolEntries(page)).email.click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText(EMAIL)
      expect(calls).toEqual(['pdf'])
      await testInfo.attach(`check-in-protocol-send-confirm-de-${viewport.name}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      await dialog.getByRole('button', { name: de.confirm }).click()
      await expect(page.locator('[data-sonner-toast]', { hasText: de.sent.replace('{{email}}', EMAIL) })).toBeVisible()
      expect(calls).toEqual(['pdf', 'email'])
      await testInfo.attach(`check-in-protocol-sent-de-${viewport.name}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      expect(errors.filter((error) => error !== printFrameFailure)).toEqual([])
    })
  }

  for (const blocked of [
    { key: 'noEmail', scenario: { email: null }, name: 'no-email' },
    { key: 'unconfirmed', scenario: { confirmed: false }, name: 'unconfirmed-email' },
  ] as const) {
    test(`WHEN the address is unusable (${blocked.name}) THEN the mail entry says what is missing`, async ({ page }, testInfo) => {
      await page.setViewportSize(VIEWPORTS[0])
      const { calls, errors } = await openOrder(page, blocked.scenario)
      const { print, email } = await openProtocolEntries(page)
      await expect(email).toBeDisabled()
      await expect(email).toContainText(de[blocked.key])
      await expect(print).toBeEnabled()
      await expectTouchTargets(page, [print, email])
      await testInfo.attach(`check-in-protocol-${blocked.name}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(calls).toEqual([])
      expect(errors).toEqual([])
    })
  }

  test('WHEN the mail cannot be delivered THEN the reason is shown', async ({ page }, testInfo) => {
    const { errors } = await openOrder(page, { sendStatus: 422 })
    await (await openProtocolEntries(page)).email.click()
    await page.getByTestId('check-in-protocol-email-confirm').click()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]')).toContainText('nicht per E-Mail versendet')
    await testInfo.attach('check-in-protocol-send-failed-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the check-in is still open THEN no protocol is offered', async ({ page }, testInfo) => {
    const { errors } = await openOrder(page, { completed: false })
    await expect(page.getByTestId('workshop-order-check-in-link')).toBeVisible()
    const { print, email } = await openProtocolEntries(page)
    await expect(print).toHaveCount(0)
    await expect(email).toHaveCount(0)
    await testInfo.attach('check-in-protocol-open-check-in-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN Strg+K is opened on the order THEN print and mail are offered', async ({ page }, testInfo) => {
    await openOrder(page)
    await expect((await openProtocolEntries(page)).print).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expectPaletteActions(page, [de.printPalette, de.emailPalette], async () => {
      await testInfo.attach('check-in-protocol-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('WHEN the UI is English THEN the entries are English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.setViewportSize(VIEWPORTS[0])
    await openOrder(page)
    const { print, email } = await openProtocolEntries(page, enWorkshop.checkIn.protocol, enWorkshop.orderPage.documents)
    await expect(print).toBeVisible()
    await expect(email).toBeVisible()
    await testInfo.attach('check-in-protocol-entries-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
