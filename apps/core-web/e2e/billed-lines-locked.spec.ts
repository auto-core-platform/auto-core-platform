import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { completedOrderWithLoaner, flowErrors, json } from './utils/stale-draft-world'
import { pageOverflow } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/** AUT-4050: lines of an issued invoice are locked, and the order is not invoiced while a line is unbilled. */
const ORDER_ID = 'wo-aut-4050'
const LINE_ID = '8c1f6c8e-0000-4000-8000-000000004050'
const INVOICE_ID = '70aa2593-fe13-493b-bb44-000000004050'

const refusal = (code: string) => ({
  status: 409,
  contentType: 'application/json',
  body: JSON.stringify({ code, message: code }),
})

async function refuseLineChange(page: Page) {
  const workshop = new WorkshopPOM(page)
  const line = { id: LINE_ID, type: 'LABOR', itemNo: 'LAB-1', description: 'Bremsen', qty: 1, unitPrice: 100 }
  await workshop.mockOrderDetails(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, [line])
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), (route) =>
    route.fulfill(refusal('WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED')),
  )
  await workshop.gotoOrder(ORDER_ID)
}

for (const { locale, width, copy, errorsCopy } of [
  { locale: 'de', width: 375, copy: deWorkshop, errorsCopy: deErrors },
  { locale: 'de', width: 1280, copy: deWorkshop, errorsCopy: deErrors },
  { locale: 'en', width: 375, copy: enWorkshop, errorsCopy: enErrors },
] as const) {
  test(`WHEN a billed line is changed (${locale}, ${width}px) THEN the field is marked and the lock reason shows`, async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 409, urlSuffix: '/line-items' })
    await page.setViewportSize({ width, height: 812 })
    await page.addInitScript(([key, lang]) => localStorage.setItem(key, lang), [UI_LANGUAGE_STORAGE_KEY, locale])
    await refuseLineChange(page)
    await page.locator('[data-workshop-task-row="true"]').first().locator('button[aria-expanded]').first().click()

    const qty = page.getByRole('textbox', { name: copy.taskLineEditor.quantityAria.replace('{{name}}', 'Bremsen') })
    await qty.fill('3')
    await qty.press('Enter')

    const reason = page.getByRole('alert').filter({ hasText: errorsCopy.codes.WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED })
    await expect(reason.first()).toBeVisible()
    await expect(qty).toHaveAttribute('aria-invalid', 'true')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await qty.evaluate((el) => el.closest('[role="cell"]')?.scrollIntoView({ block: 'center', inline: 'center' }))
    await testInfo.attach(`aut-4050-billed-line-locked-${locale}-${width}`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors.filter((entry) => /line-items|pageerror/.test(entry))).toEqual([])
  })
}

for (const width of [375, 1280]) {
  test(`WHEN the last invoice would leave a line unbilled (de, ${width}px) THEN it is refused with the reason`, async ({ page }, testInfo) => {
    const errors = flowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    const order = completedOrderWithLoaner(ORDER_ID, 'WO-2026-4050', false)
    const draft = {
      id: INVOICE_ID,
      status: 'DRAFT',
      invoice_number: null,
      draft_number: 'RE-D-4050',
      workshop_order_id: ORDER_ID,
      items: [{ id: 'i1', workshop_task_line_item_id: 'line-1', description: 'Oil Filter', quantity: '2', unit_price: '19.90', line_total: '39.80', tax_rate: '20.00' }],
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
      total_net: '39.80',
      total_tax: '7.96',
      total_gross: '47.76',
    }
    await json(page, `/api/workshop/orders/${ORDER_ID}`, { ...order, invoice: { id: INVOICE_ID } })
    await json(page, `/api/workshop/orders/${ORDER_ID}/estimates`, [])
    await json(page, `/api/workshop/orders/${ORDER_ID}/check-in`, null)
    await json(page, `/api/workshop/orders/${ORDER_ID}/warranty-claims`, { data: [] })
    await json(page, '/api/vehicles/veh-123', order.vehicle)
    await json(page, '/api/vehicles/veh-123/notices', { data: [], open_count: 0 })
    await json(page, '/api/vehicles/veh-123/inspection-records', [])
    await json(page, `/api/sales/invoices/${INVOICE_ID}`, draft)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${INVOICE_ID}/issue`), (route) =>
      route.fulfill(refusal('INVOICE_ORDER_HAS_UNBILLED_LINES')),
    )
    await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()

    const issue = deWorkshop.checkoutSummary.issue
    await page.getByRole('button', { name: issue, exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: issue, exact: true }).click()

    await expect(page.getByText(deErrors.codes.INVOICE_ORDER_HAS_UNBILLED_LINES).first()).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`aut-4050-unbilled-line-issue-refused-de-${width}`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors()).toEqual([])
  })
}
