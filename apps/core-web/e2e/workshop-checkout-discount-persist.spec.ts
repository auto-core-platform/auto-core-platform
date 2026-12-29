import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { checkoutTask } from './utils/checkout-abrechnung'
import { flowErrors, json } from './utils/stale-draft-world'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { expectIssuedInvoice } from './utils/workshop-order-page'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const orderId = 'wo-aut-4046'
const invoiceId = '70aa2593-fe13-493b-bb44-632d4fbf4046'
const copy = deWorkshop.checkoutSummary
const leave = deWorkshop.checkout.discountLeave
const taskTitle = 'Arbeit'
const taskField = copy.taskDiscountFor.replace('{{task}}', taskTitle)

interface World {
  draft: boolean
  issued: boolean
  percent: number | null
  /** AUT-4064: the agreed gross final price the server has applied. */
  target: number | null
  patches: unknown[]
  /** The next discount PATCH is refused. */
  refuseDiscount: boolean
}

const newWorld = (over: Partial<World> = {}): World => ({
  draft: false,
  issued: false,
  percent: null,
  target: null,
  patches: [],
  refuseDiscount: false,
  ...over,
})

/** One labor line of 500 net: the invoice as the server would answer it with the stored discount. */
function invoiceOf(world: World) {
  const net = world.target !== null ? world.target / 1.2 : 500 * (1 - (world.percent ?? 0) / 100)
  return {
    tax_mode: 'STANDARD',
    global_discount_type: world.target !== null ? 'FLAT_AMOUNT' : null,
    global_discount_value: world.target !== null ? (500 - net).toFixed(2) : null,
    id: invoiceId,
    status: world.issued ? 'ISSUED' : 'DRAFT',
    invoice_number: world.issued ? 'RE-2026-4046' : null,
    draft_number: 'RE-D-4046',
    workshop_order_id: orderId,
    items: [
      {
        id: 'inv-item-1',
        workshop_task_line_item_id: 'l-T1',
        description: taskTitle,
        quantity: '1',
        unit_price: '500',
        tax_rate: '20',
        line_total: String(net),
        line_discount_type: world.percent ? 'PERCENTAGE' : null,
        line_discount_value: world.percent ? String(world.percent) : null,
      },
    ],
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster' },
    total_net: net.toFixed(2),
    total_tax: (net * 0.2).toFixed(2),
    total_gross: (net * 1.2).toFixed(2),
  }
}

async function mockWorld(page: Page, world: World) {
  const task = checkoutTask('T1', taskTitle, 'DONE')
  task.lineItems[0].unitPrice = 500
  const order = createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-4046', status: 'COMPLETED', tasks: [task] })
  const answer = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body()) }),
    )
  await answer(`/api/workshop/orders/${orderId}`, () => ({
    ...order,
    status: world.issued ? 'INVOICED' : order.status,
    invoice: world.draft ? { id: invoiceId } : null,
    invoices: world.issued ? [{ id: invoiceId, status: 'ISSUED', invoice_number: 'RE-2026-4046' }] : [],
  }))
  await json(page, `/api/workshop/orders/${orderId}/estimates`, [])
  await answer(`/api/sales/invoices/${invoiceId}`, () => invoiceOf(world))
  await answer('/api/invoices/drafts', () => {
    world.draft = true
    return invoiceOf(world)
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/discounts`), (route) => {
    const body = route.request().postDataJSON() as { lineItems?: Array<{ discountValue: number | null }>; targetGross?: number }
    world.patches.push(body)
    if (world.refuseDiscount) {
      return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ code: 'INVOICE_DISCOUNT_INVALID' }) })
    }
    if (body.targetGross !== undefined) world.target = body.targetGross
    else world.percent = body.lineItems![0].discountValue
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(invoiceOf(world)) })
  })
  await answer(`/api/invoices/${invoiceId}/regenerate`, () => invoiceOf(world))
  await answer(`/api/invoices/${invoiceId}/issue`, () => {
    world.issued = true
    return invoiceOf(world)
  })
}

async function openCheckout(page: Page) {
  await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
  await expect(page.getByRole('textbox', { name: taskField })).toBeVisible()
}

const gross = (page: Page) => page.getByTestId('checkout-gross')
const createDraft = (page: Page) => page.getByRole('button', { name: copy.createDraft, exact: true })
const orderListLink = (page: Page) => page.locator('a[href="/workshop/orders"]').filter({ visible: true }).first()

for (const width of [1280, 375]) {
  test.describe(`Checkout discount is stored (AUT-4046) at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    const attach = async (page: Page, name: string) => {
      await gross(page).scrollIntoViewIfNeeded()
      await test.info().attach(`${name}-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    }

    test('WHEN 10 % is entered and the draft created THEN it survives reload, a second session and issuing', async ({ page, context }) => {
      const world = newWorld()
      const errors = flowErrors(page)
      await mockWorld(page, world)
      await openCheckout(page)

      await page.getByRole('textbox', { name: taskField }).fill('10')
      await createDraft(page).click()

      await expect.poll(() => world.percent).toBe(10)
      expect(world.patches).toEqual([{ lineItems: [{ id: 'inv-item-1', discountType: 'PERCENTAGE', discountValue: 10 }] }])
      await expect(gross(page)).toContainText('540,00')
      await attach(page, 'aut-4046-draft-created-with-discount')

      expect(errors()).toEqual([])
      await page.reload()
      await openCheckout(page)
      await expect(page.getByRole('textbox', { name: taskField })).toHaveValue('10')
      await expect(gross(page)).toContainText('540,00')
      expect(await pageOverflow(page)).toBe(0)
      if (width < 768) expect(await controlsShorterThan44(page.getByRole('textbox', { name: taskField }))).toEqual([])
      await attach(page, 'aut-4046-discount-after-reload')

      const colleague = await context.newPage()
      const colleagueErrors = flowErrors(colleague)
      await colleague.setViewportSize({ width, height: 900 })
      await mockWorld(colleague, world)
      await openCheckout(colleague)
      await expect(colleague.getByRole('textbox', { name: taskField })).toHaveValue('10')
      await attach(colleague, 'aut-4046-discount-second-session')

      await colleague.getByRole('button', { name: copy.issue, exact: true }).click()
      await colleague.getByRole('alertdialog').getByRole('button', { name: copy.issue, exact: true }).click()
      await expectIssuedInvoice(colleague, { id: invoiceId, number: 'RE-2026-4046' })
      await expect(gross(colleague)).toContainText('540,00')
      await attach(colleague, 'aut-4046-issued-with-discount')
      // The reload cancels requests still loading; those are not errors of the flow.
      expect(errors().filter((e) => !e.startsWith('requestfailed: '))).toEqual([])
      expect(colleagueErrors()).toEqual([])
    })

    test('WHEN the discount of a draft is changed and the field left THEN it is saved, and regenerating keeps it', async ({ page }) => {
      const world = newWorld({ draft: true, percent: 10 })
      const errors = flowErrors(page)
      await mockWorld(page, world)
      await openCheckout(page)

      const field = page.getByRole('textbox', { name: taskField })
      await field.fill('5')
      expect(world.patches).toHaveLength(0)
      await field.blur()

      await expect.poll(() => world.percent).toBe(5)
      await expect(gross(page)).toContainText('570,00')
      await attach(page, 'aut-4046-discount-saved-on-blur')

      await page.getByRole('button', { name: copy.regenerateDraft, exact: true }).click()
      await expect(page.getByText(deWorkshop.checkout.toast.draftRegenerated).first()).toBeVisible()
      await expect(field).toHaveValue('5')
      await expect(gross(page)).toContainText('570,00')
      await attach(page, 'aut-4046-discount-kept-after-regenerate')
      expect(errors()).toEqual([])
    })

    test('WHEN a decimal comma is typed on a draft THEN that discount replaces the stored one', async ({ page }) => {
      const world = newWorld({ draft: true, percent: 10 })
      const errors = flowErrors(page)
      await mockWorld(page, world)
      await openCheckout(page)

      const field = page.getByRole('textbox', { name: taskField })
      await field.fill('7,5')
      await field.blur()

      await expect.poll(() => world.percent).toBe(7.5)
      expect(world.patches).toEqual([{ lineItems: [{ id: 'inv-item-1', discountType: 'PERCENTAGE', discountValue: 7.5 }] }])
      await expect(field).toHaveValue('7,5')
      await expect(gross(page)).toContainText('555,00')
      await attach(page, 'aut-4046-discount-decimal-comma')
      expect(errors()).toEqual([])
    })

    test('WHEN leaving with a discount and no draft THEN the page asks first', async ({ page }) => {
      const world = newWorld()
      const errors = flowErrors(page)
      await mockWorld(page, world)
      await openCheckout(page)
      await page.getByRole('textbox', { name: taskField }).fill('10')

      await orderListLink(page).click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('heading', { name: leave.title })).toBeVisible()
      await attach(page, 'aut-4046-leave-asks')
      await dialog.getByRole('button', { name: leave.stay }).click()
      await expect(page.getByRole('textbox', { name: taskField })).toHaveValue('10')

      await orderListLink(page).click()
      await dialog.getByRole('button', { name: leave.discard }).click()
      await expect(page).toHaveURL(/\/workshop\/orders$/)
      expect(errors()).toEqual([])
    })

    test('WHEN € 300 is agreed as final price THEN the server gets it and the draft is issued at € 300,00', async ({ page }) => {
      const world = newWorld({ draft: true })
      const errors = flowErrors(page)
      await mockWorld(page, world)
      await openCheckout(page)

      const price = page.getByRole('textbox', { name: deWorkshop.invoiceDiscount.finalPrice })
      await price.fill('300')
      await price.press('Enter')

      await expect(gross(page)).toContainText('300,00')
      expect(world.patches[0]).toEqual({ targetGross: 300 })
      await expect(page.getByRole('textbox', { name: deWorkshop.invoiceDiscount.label })).toHaveValue('250')
      expect(await pageOverflow(page)).toBe(0)
      if (width < 768) expect(await controlsShorterThan44(price)).toEqual([])
      await price.scrollIntoViewIfNeeded()
      await test.info().attach(`aut-4064-final-price-300-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })

      await page.getByRole('button', { name: copy.issue, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: copy.issue, exact: true }).click()
      await expectIssuedInvoice(page, { id: invoiceId, number: 'RE-2026-4046' })
      await expect(gross(page)).toContainText('300,00')
      expect(errors()).toEqual([])
    })

    test('WHEN no discount is entered THEN no discount request is sent and leaving does not ask', async ({ page }) => {
      const world = newWorld()
      await mockWorld(page, world)
      await openCheckout(page)
      await createDraft(page).click()
      await expect(page.getByRole('button', { name: copy.issue, exact: true })).toBeVisible()
      await attach(page, 'aut-4046-draft-without-discount')

      await orderListLink(page).click()

      await expect(page).toHaveURL(/\/workshop\/orders$/)
      expect(world.patches).toEqual([])
    })

    test('WHEN saving the discount fails THEN the error shows and leaving asks', async ({ page }) => {
      const world = newWorld({ draft: true, refuseDiscount: true })
      await mockWorld(page, world)
      await openCheckout(page)
      const field = page.getByRole('textbox', { name: taskField })
      await field.fill('10')
      await field.blur()

      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
      await expect(field).toHaveValue('10')
      await attach(page, 'aut-4046-discount-save-failed')

      await orderListLink(page).click()
      await expect(page.getByRole('alertdialog').getByRole('heading', { name: leave.title })).toBeVisible()
    })
  })
}

test.describe('Checkout discount validation (AUT-4063) at 375px', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 })
  })

  const range = copy.discountRange.replace('{{max}}', '100 %')
  const issue = (page: Page) => page.getByRole('button', { name: copy.issue, exact: true })

  async function expectRefused(page: Page, value: string) {
    const field = page.getByRole('textbox', { name: taskField })
    await field.fill(value)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription(range)
    await field.blur()
  }

  test('WHEN abc, -5 or 150 is entered without a draft THEN creating the draft is blocked at once', async ({ page }) => {
    const world = newWorld()
    const errors = flowErrors(page)
    await mockWorld(page, world)
    await openCheckout(page)

    for (const value of ['abc', '-5', '150']) {
      await expectRefused(page, value)
      await expect(createDraft(page)).toBeDisabled()
      await expect(createDraft(page)).toHaveAccessibleDescription(copy.disabledInvalidDiscount)
    }
    expect(await pageOverflow(page)).toBe(0)
    await page.getByRole('textbox', { name: taskField }).scrollIntoViewIfNeeded()
    await test.info().attach('aut-4063-invalid-discount-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })

    await page.getByRole('textbox', { name: taskField }).fill('10')
    await expect(createDraft(page)).toBeEnabled()
    expect(world.patches).toEqual([])
    expect(errors()).toEqual([])
  })

  test('WHEN 150 is entered on a draft THEN issuing is blocked and nothing is sent, and 10,5 is stored', async ({ page }) => {
    const world = newWorld({ draft: true })
    const errors = flowErrors(page)
    await mockWorld(page, world)
    await openCheckout(page)

    await expectRefused(page, '150')
    await expect(issue(page)).toBeDisabled()
    await expect(issue(page)).toHaveAccessibleDescription(copy.disabledInvalidDiscount)
    expect(world.patches).toEqual([])

    const field = page.getByRole('textbox', { name: taskField })
    await field.fill('10,5')
    await field.blur()
    await expect.poll(() => world.percent).toBe(10.5)
    await expect(field).not.toHaveAttribute('aria-invalid')
    await expect(issue(page)).toBeEnabled()
    await expect(gross(page)).toContainText('537,00')
    await test.info().attach('aut-4063-comma-discount-stored-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors()).toEqual([])
  })
})
