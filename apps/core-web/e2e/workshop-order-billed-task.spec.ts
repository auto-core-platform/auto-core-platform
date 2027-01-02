import { expect, test, type Locator, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings, createMockWorkshopOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'wo-aut-4962'
const NOTE = 'Kerze Zylinder 2 verrußt. Kompression prüfen, Zündspule und Stecker kontrolliert, Probefahrt ohne Befund.'

const labor = (id: string, description: string, qty: number, unitPrice: number) => ({
  id, type: 'LABOR', itemNo: `AW-${id}`, description, qty, unitPrice, standardAw: qty,
})

/** A finished order: the customer has the issued invoice, the one for the manufacturer is still a draft. */
async function openOrder(page: Page, withCustomerInvoice = false) {
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-4962')
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4962', status: 'COMPLETED' }),
    notes: 'Kunde holt das Fahrzeug nach 16 Uhr.',
    billing_round: 0,
    invoice: withCustomerInvoice ? { id: 'inv-customer' } : null,
    invoices: [
      { id: 'inv-customer', status: 'ISSUED', invoice_number: 'RE-2026-4962', cost_bearer: 'CUSTOMER', billing_round: 0, line_item_ids: ['plugs'] },
      { id: 'inv-maker', status: 'DRAFT', draft_number: 'RE-D-4962', cost_bearer: 'WARRANTY', billing_round: 0, line_item_ids: ['wiper'] },
    ],
    tasks: [
      {
        id: 'task-plugs', title: 'Zündkerzen ersetzen', done: true, status: 'DONE', cost_bearer: 'CUSTOMER',
        lineItems: [labor('plugs', 'Zündkerzen ersetzen', 0.5, 110)], mechanicNotes: NOTE, trackedHours: 1,
      },
      {
        id: 'task-wiper', title: 'Wischermotor ersetzen', done: true, status: 'DONE', cost_bearer: 'WARRANTY',
        lineItems: [labor('wiper', 'Wischermotor ersetzen', 1, 110)], mechanicNotes: '', trackedHours: 1,
      },
    ],
  }
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/warranty-claims`, { data: [], meta: { total: 0 } })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/documents`, { documents: [], photos: [] })
  await mockJson(page, '/api/finance/settings', { ...createMockFinanceSettings(), split_invoicing_enabled: true })
  await mockJson(page, `/api/invoices/workshop-orders/${ORDER_ID}/payer-options`, { task_proposals: [], task_payers: [], possible_payers: [] })
  await mockJson(page, `/api/invoices/workshop-orders/${ORDER_ID}/cost-bearers`, {
    split_invoicing: true,
    internal_net: null,
    recall_tasks_without_payer: [],
    warranty_lines_without_claim: 0,
    groups: [
      { cost_bearer: 'CUSTOMER', total_net: '55.00', total_tax: '11.00', total_gross: '66.00', payer_missing: false, payer_names: [] },
      { cost_bearer: 'WARRANTY', total_net: '110.00', total_tax: '22.00', total_gross: '132.00', payer_missing: false, payer_names: ['Hersteller GmbH'] },
    ],
  })
  if (withCustomerInvoice) {
    await mockJson(page, '/api/sales/invoices/inv-customer', {
      id: 'inv-customer', status: 'ISSUED', invoice_number: 'RE-2026-4962', date: '2026-11-05', items: [],
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
      total_net: '55.00', total_tax: '11.00', total_gross: '66.00', paid_amount: '0.00', outstanding_amount: '66.00', credited_amount: '0.00',
    })
    await mockJson(page, '/api/invoices/inv-customer/deliveries', { deliveries: [] })
  }
  await new AutoCorePage(page, 'WO-2026-4962').navigate(`/workshop/orders/${ORDER_ID}`)
}

const taskToggle = (page: Page, title: string) => page.locator('[data-row-toggle]').filter({ hasText: title })

for (const { width, height, scheme } of [
  { width: 1440, height: 900, scheme: '' },
  { width: 1440, height: 900, scheme: '-dark' },
  { width: 390, height: 844, scheme: '' },
]) {
  test(`WHEN the customer invoice is issued THEN only its task is fixed and time over plan stands out (AUT-4962, ${width}${scheme})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width, height })
    if (scheme) await page.emulateMedia({ colorScheme: 'dark' })
    await openOrder(page)

    await taskToggle(page, 'Zündkerzen ersetzen').click()
    const billed = page.getByText(deWorkshop.taskList.billedBy.replace('{{number}}', 'RE-2026-4962'))
    await expect(billed).toBeVisible()
    await expect(page.getByRole('button', { name: deWorkshop.taskList.titleEdit })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: deWorkshop.taskList.costBearer })).toBeDisabled()
    await expect(page.getByTestId('task-clocked-task-plugs')).toContainText('0,50 über Soll')
    await expect(page.getByText(NOTE)).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    await taskToggle(page, 'Zündkerzen ersetzen').evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 120))
    await testInfo.attach(`workshop-order-billed-task-de-${width}${scheme}`, { body: await page.screenshot(), contentType: 'image/png' })

    await taskToggle(page, 'Wischermotor ersetzen').click()
    await expect(page.getByRole('button', { name: deWorkshop.taskList.titleEdit })).toBeVisible()
    await expect(page.getByRole('combobox', { name: deWorkshop.taskList.costBearer })).toBeEnabled()
    await expect(page.getByRole('button', { name: deWorkshop.taskLineEditor.addLine })).toBeVisible()
    expect(errors).toEqual([])
  })
}

const boxOf = async (locator: Locator) => (await locator.boundingBox())!

for (const { width, height, oneRow } of [
  { width: 768, height: 1024, oneRow: true },
  { width: 390, height: 844, oneRow: false },
]) {
  test(`WHEN the invoice is issued THEN its buttons stand ${oneRow ? 'in one row' : 'below each other'} and clear of the amounts (AUT-4962, ${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await openOrder(page, true)
    const bar = page.getByTestId('document-totals')
    const issued = page.getByTestId('issued-invoice-actions')
    const main = page.getByTestId('workshop-order-main-action').getByRole('button').first()
    await expect(issued.getByRole('button')).toHaveText([deSales.invoices.detail.print, deSales.invoices.detail.mail])
    await expect(main).toBeVisible()
    if (oneRow) await expect(bar).toContainText(deWorkshop.checkout.totals.netCustomer)
    await expect(async () => {
      const buttons = [await boxOf(issued.getByRole('button').first()), await boxOf(issued.getByRole('button').last()), await boxOf(main)]
      const amounts = await boxOf(bar.locator('dl').first())
      const middles = buttons.map((box) => box.y + box.height / 2)
      const spread = Math.max(...middles) - Math.min(...middles)
      if (oneRow) expect(spread).toBeLessThanOrEqual(1)
      else expect(Math.abs(middles[0]! - middles[2]!)).toBeGreaterThan(20)
      for (const box of buttons) {
        const beside = box.x >= amounts.x + amounts.width || box.x + box.width <= amounts.x
        const apart = box.y >= amounts.y + amounts.height || box.y + box.height <= amounts.y
        expect(beside || apart).toBe(true)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
      }
    }).toPass({ timeout: 10_000 })
    expect(await pageOverflow(page)).toBe(0)
    await testInfo.attach(`workshop-order-totals-bar-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the screen is very wide THEN the order takes more of it and the side column grows most in proportion (AUT-4962)', async ({ page }, testInfo) => {
  const widths = async () => {
    const [document, main, aside] = await Promise.all(['document-page', 'document-main', 'document-aside'].map((id) => boxOf(page.getByTestId(id))))
    return { document: document!.width, main: main!.width, aside: aside!.width }
  }
  await page.setViewportSize({ width: 2000, height: 1100 })
  await openOrder(page)
  const before = await widths()
  await page.setViewportSize({ width: 2400, height: 1200 })
  await expect(async () => {
    const after = await widths()
    expect(after.document).toBeGreaterThan(before.document)
    expect(after.main).toBeGreaterThan(before.main)
    expect(after.aside / before.aside).toBeGreaterThan(after.main / before.main)
  }).toPass({ timeout: 10_000 })
  expect(await pageOverflow(page)).toBe(0)
  await testInfo.attach('workshop-order-wide-de-2400', { body: await page.screenshot(), contentType: 'image/png' })
})
