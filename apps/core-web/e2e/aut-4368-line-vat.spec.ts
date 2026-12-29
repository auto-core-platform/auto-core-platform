import { test, expect, type Locator, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { checkoutTask } from './utils/checkout-abrechnung'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { openLineDetails } from './utils/workshop-order-page'
import { revealSettled } from './utils/reveal'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-4368: every order line has its own VAT rate; a 0 % line carries a reason. */
const ORDER_ID = 'WS-AUT-4368'
const tle = deWorkshop.taskLineEditor
const vehicle = { make: 'Skoda', model: 'Octavia' }
// Not "li-…": the page takes that for a line that is not saved yet and sends it without its id.
const fee = { id: 'line-fee', type: 'FEE', itemNo: 'G-1', description: 'Zulassung', qty: 1, unitPrice: 50, taxRate: 20, taxReason: null }
const part = { id: 'line-part', type: 'PART', itemNo: 'P-100', description: 'Handbuch', qty: 1, unitPrice: 100, taxRate: 10, taxReason: null, catalogItemId: null }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const named = (template: string, name: string) => template.replace('{{name}}', name)

async function openLines(page: Page) {
  const workshop = new WorkshopPOM(page)
  let lineItems: unknown[] = [part, fee]
  const saves: Array<Array<Record<string, unknown>>> = []
  const payload = () => ({ ...workshop.orderPayload(ORDER_ID, vehicle, lineItems), allowedTaxRates: [20, 13, 10, 0] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (r) => r.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (r) => r.fulfill(json(payload())))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> }
    saves.push(body.items)
    lineItems = body.items
    await route.fulfill(json(payload()))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/VEH-1'), (r) => r.fulfill(json(payload().vehicle)))
  await workshop.gotoOrder(ORDER_ID)
  await workshop.openTask('General Inspection')
  return { saves }
}

async function attach(page: Page, testInfo: TestInfo, name: string, target: Locator) {
  await revealSettled(target)
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

for (const width of [375, 1280]) {
  test.describe(`AUT-4368 VAT per line at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`WHEN the order opens THEN each line shows its rate and only country rates are offered (de ${width})`, async ({ page }, testInfo) => {
      await openLines(page)
      await openLineDetails(page, part.description)
      await openLineDetails(page, fee.description)
      const rate = page.getByRole('combobox', { name: named(tle.vatAria, part.description) })
      await expect(rate).toHaveValue('10')
      await expect(page.getByRole('combobox', { name: named(tle.vatAria, fee.description) })).toHaveValue('20')
      expect(await rate.locator('option').allTextContents()).toEqual(['20 %', '13 %', '10 %', '0 %'])
      expect(await pageOverflow(page)).toBe(0)
      if (width < 768) expect(await controlsShorterThan44(rate)).toEqual([])
      await attach(page, testInfo, `aut-4368-line-rates-de-${width}`, rate)
    })

    test(`WHEN 0 % is chosen and a reason entered THEN both are saved (de ${width})`, async ({ page }, testInfo) => {
      const { saves } = await openLines(page)
      await openLineDetails(page, fee.description)
      await page.getByRole('combobox', { name: named(tle.vatAria, fee.description) }).selectOption('0')
      await expect.poll(() => saves.length).toBe(1)
      const reason = page.getByRole('combobox', { name: named(tle.vatReasonAria, fee.description) })
      await expect(reason).toHaveAttribute('aria-required', 'true')
      await attach(page, testInfo, `aut-4368-zero-rate-reason-empty-de-${width}`, reason)

      await reason.fill(tle.vatReasonPassThrough)
      await reason.press('Enter')
      await expect.poll(() => saves.length).toBe(2)
      expect(saves[1]).toEqual(
        expect.arrayContaining([expect.objectContaining({ itemNo: 'G-1', taxRate: 0, taxReason: tle.vatReasonPassThrough })]),
      )
      await expect(reason).toHaveValue(tle.vatReasonPassThrough)
      expect(await pageOverflow(page)).toBe(0)
      await attach(page, testInfo, `aut-4368-zero-rate-reason-saved-de-${width}`, reason)
    })

    test(`WHEN lines differ in rate THEN checkout lists VAT per rate, and a missing reason is named (de ${width})`, async ({ page }, testInfo) => {
      const task = checkoutTask('T1', 'Service', 'DONE')
      task.lineItems = [
        { ...task.lineItems[0], id: 'l-1', unitPrice: 200, taxRate: 20 },
        { ...task.lineItems[0], id: 'l-2', itemNo: 'BOOK', description: 'Handbuch', unitPrice: 100, taxRate: 10 },
      ] as typeof task.lineItems
      const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4368', status: 'COMPLETED', tasks: [task] })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (r) => r.fulfill(json(order)))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (r) => r.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (r) => r.fulfill(json(null)))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (r) => r.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${order.vehicle.id}`), (r) => r.fulfill(json(order.vehicle)))
      await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/drafts'), (r) =>
        r.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'WORKSHOP_ZERO_RATE_REASON_REQUIRED', description: 'Zulassung' }),
        }),
      )
      await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${ORDER_ID}`)
      await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()

      // 200 at 20 % = 40, 100 at 10 % = 10, gross 350.
      const gross = page.getByTestId('checkout-gross')
      await expect(gross).toContainText('350,00')
      // Beside the total in the bar; a phone has no room there and lists them in the checkout.
      const vatRows = page.getByTestId(width < 768 ? 'checkout-summary-vat' : /^checkout-vat-\d+$/)
      await expect(vatRows).toHaveCount(2)
      await expect(vatRows.nth(0)).toContainText('10,00')
      await expect(vatRows.nth(1)).toContainText('40,00')
      await attach(page, testInfo, `aut-4368-checkout-vat-per-rate-de-${width}`, vatRows.nth(1))

      await page.getByRole('button', { name: deWorkshop.checkoutSummary.createDraft, exact: true }).click()
      const message = page.getByText(
        deErrors.codes.WORKSHOP_ZERO_RATE_REASON_REQUIRED.replace('{{description}}', 'Zulassung'),
      )
      await expect(message.first()).toBeVisible()
      await attach(page, testInfo, `aut-4368-missing-reason-error-de-${width}`, message.first())
    })
  })
}

test.describe('AUT-4378 deduction dialog at 375px', () => {
  test.use({ viewport: { width: 375, height: 900 } })

  test('WHEN "Abzug hinzufügen" is chosen on a task THEN the dialog asks for text, amount, reason and account (de 375)', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/deduction-accounts'), (r) =>
      r.fulfill(json([{ id: 7, name: 'Abzüge', accountNumber: '8736' }])),
    )
    await openLines(page)
    await page.getByTestId('task-deduction-trigger-TASK-1').click()
    const dialog = page.getByRole('dialog', { name: deWorkshop.deduction.add })
    await expect(dialog.getByRole('button', { name: deWorkshop.deduction.submit })).toBeDisabled()
    await expect(dialog.getByText(deWorkshop.deduction.missing.text)).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    // Radix keeps a 1x1 native select beside its trigger for form semantics; nobody can touch it.
    expect((await controlsShorterThan44(dialog)).filter((control) => !control.endsWith(' 1x1'))).toEqual([])
    await attach(page, testInfo, 'aut-4378-deduction-dialog-de-375', dialog)
  })
})
