import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings, createMockWorkshopOrder } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'wo-aut-4962'
const NOTE = 'Kerze Zylinder 2 verrußt. Kompression prüfen, Zündspule und Stecker kontrolliert, Probefahrt ohne Befund.'

const labor = (id: string, description: string, qty: number, unitPrice: number) => ({
  id, type: 'LABOR', itemNo: `AW-${id}`, description, qty, unitPrice, standardAw: qty,
})

/** A finished order: the customer has the issued invoice, the one for the manufacturer is still a draft. */
async function openOrder(page: Page) {
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-4962')
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4962', status: 'COMPLETED' }),
    notes: 'Kunde holt das Fahrzeug nach 16 Uhr.',
    billing_round: 0,
    invoice: null,
    invoices: [
      { id: 'inv-customer', status: 'ISSUED', invoice_number: 'RE-2026-4962', cost_bearer: 'CUSTOMER', billing_round: 0 },
      { id: 'inv-maker', status: 'DRAFT', draft_number: 'RE-D-4962', cost_bearer: 'WARRANTY', billing_round: 0 },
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
  await new AutoCorePage(page, 'WO-2026-4962').navigate(`/workshop/orders/${ORDER_ID}`)
}

const taskToggle = (page: Page, title: string) => page.locator('[data-row-toggle]').filter({ hasText: title })

for (const { width, height, dark } of [
  { width: 1440, height: 900, dark: false },
  { width: 1440, height: 900, dark: true },
  { width: 390, height: 844, dark: false },
]) {
  const name = `workshop-order-billed-task-de-${width}${dark ? '-dark' : ''}`
  test(`WHEN the customer invoice is issued THEN only its task is fixed and time over plan stands out (AUT-4962, ${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width, height })
    if (dark) await page.emulateMedia({ colorScheme: 'dark' })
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
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })

    await taskToggle(page, 'Wischermotor ersetzen').click()
    await expect(page.getByRole('button', { name: deWorkshop.taskList.titleEdit })).toBeVisible()
    await expect(page.getByRole('combobox', { name: deWorkshop.taskList.costBearer })).toBeEnabled()
    await expect(page.getByRole('button', { name: deWorkshop.taskLineEditor.addLine })).toBeVisible()
    expect(errors).toEqual([])
  })
}
