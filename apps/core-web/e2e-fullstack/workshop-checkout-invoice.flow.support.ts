import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import type { E2eFullstackFixture } from '../../core-api/test/e2e-fullstack/seed-fixture.ts'
import { DE_FULLSTACK_WORKSHOP } from './de-copy.ts'
import workshopEn from '../../../locales/en/workshop.json' with { type: 'json' }

type ApiAuth = { Authorization: string }

export type CompletedWorkshopOrder = {
  id: string
  order_number: string
}

export function apiBase() {
  return `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`
}

export function authHeaders(fixture: E2eFullstackFixture): ApiAuth {
  return { Authorization: `Bearer ${fixture.authToken}` }
}

type WorkshopLineSeed = {
  type: 'LABOR' | 'FEE'
  itemNo: string
  description: string
  qty: number
  unitPrice: number
}

export async function createCompletedWorkshopOrder(
  request: APIRequestContext,
  fixture: E2eFullstackFixture,
  options: {
    unitPrice?: number
    description?: string
    lineItems?: WorkshopLineSeed[]
  } = {},
): Promise<CompletedWorkshopOrder> {
  const unitPrice = options.unitPrice ?? 90
  const description = options.description ?? 'Brake labor (AUT-965)'
  const lineItems: WorkshopLineSeed[] =
    options.lineItems ??
    [
      {
        type: 'LABOR',
        itemNo: 'LAB-965',
        description,
        qty: 1,
        unitPrice,
      },
    ]
  const headers = authHeaders(fixture)

  const vehicleResponse = await request.post(`${apiBase()}/vehicles`, {
    headers,
    data: {
      customer_id: fixture.customerId,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      vin: `WVWE2E${Date.now().toString().slice(-11)}`,
      plate: `W-965-${Date.now().toString().slice(-4)}`,
    },
  })
  expect(vehicleResponse.ok()).toBeTruthy()
  const vehicle = (await vehicleResponse.json()) as { id: string }

  const orderResponse = await request.post(`${apiBase()}/workshop/orders`, {
    headers,
    data: {
      customerId: fixture.customerId,
      vehicleId: vehicle.id,
      odometer: 120_000,
      fuelLevel: 40,
    },
  })
  expect(orderResponse.ok()).toBeTruthy()
  const order = (await orderResponse.json()) as CompletedWorkshopOrder

  const taskResponse = await request.post(`${apiBase()}/workshop/orders/${order.id}/tasks`, {
    headers,
    data: { title: 'AUT-965 billing' },
  })
  expect(taskResponse.ok()).toBeTruthy()
  const task = (await taskResponse.json()) as { id: string }

  const lineItemsResponse = await request.patch(
    `${apiBase()}/workshop/orders/${order.id}/tasks/${task.id}/line-items`,
    {
      headers,
      data: {
        expectedLineItemsVersion: 0,
        items: lineItems,
      },
    },
  )
  expect(lineItemsResponse.ok()).toBeTruthy()

  const completeTask = await request.patch(
    `${apiBase()}/workshop/orders/${order.id}/tasks/${task.id}`,
    {
      headers,
      data: { status: 'DONE' },
    },
  )
  expect(completeTask.ok()).toBeTruthy()
  expect((await completeTask.json()).status).toBe('COMPLETED')

  return order
}

/** The billing panel is titled with the draft and its number once there is one. */
export async function openWorkshopCheckout(page: Page, orderId: string, { hasDraft = false } = {}) {
  const { title, titleDraft } = DE_FULLSTACK_WORKSHOP.checkoutSummary
  const heading = hasDraft ? new RegExp(`^${titleDraft.replace('{{number}}', '\\S+')}$`) : title
  await page.goto(`/workshop/orders/${orderId}`)
  await page
    .getByRole('button', { name: DE_FULLSTACK_WORKSHOP.checkout.primaryAction, exact: true })
    .click()
  await expect(
    page.getByRole('heading', { level: 2, name: heading, exact: true }),
  ).toBeVisible()
}

type TotalsCopy = { checkoutSummary: { net: string; vat: string }; costBearers: { customerPays: string } }

/** "18,00" of a formatted amount, whatever its currency sign and separators. */
const cents = (text: string) => Number(text.replace(/\D/g, ''))

/**
 * One amount of the open checkout as "18,00", read under its label. The totals bar of the order names net, VAT per rate
 * and what the customer pays; on a phone it only has room for the last one, so net and VAT stand in the checkout itself.
 */
export async function readCheckoutAmount(page: Page, amount: 'net' | 'vat' | 'gross', copy: TotalsCopy = DE_FULLSTACK_WORKSHOP) {
  const rows = {
    net: page.getByTestId('checkout-net'),
    vat: page.getByTestId(/^checkout-(summary-)?vat(-\d+)?$/).filter({ visible: true }),
    gross: page.getByTestId('checkout-gross'),
  }[amount]
  const label = { net: copy.checkoutSummary.net, vat: copy.checkoutSummary.vat, gross: copy.costBearers.customerPays }[amount]
  await expect(rows.first()).toBeVisible()
  await expect(rows.first()).toContainText(label)
  // The label comes first ("USt. 20 %"), the amount second.
  const amounts = await rows.locator('dd:first-of-type, span:last-child').allTextContents()
  expect(amounts.length).toBeGreaterThan(0)
  const total = amounts.reduce((sum, text) => sum + cents(text), 0)
  return (total / 100).toFixed(2).replace('.', ',')
}

/** "Gesamt" in the open checkout of a phone. */
export async function readPhoneCheckoutTotal(page: Page) {
  const row = page.locator('#order-checkout div.flex.items-center.justify-between').filter({
    has: page.getByText(DE_FULLSTACK_WORKSHOP.checkoutSummary.total, { exact: true }),
  })
  await expect(row).toBeVisible()
  return (await row.locator('span').last().textContent())?.trim() ?? ''
}

export async function createCheckoutDraftInvoice(page: Page) {
  await page
    .getByRole('button', { name: DE_FULLSTACK_WORKSHOP.checkoutSummary.createDraft })
    .click()
  const draftToastPrefix = DE_FULLSTACK_WORKSHOP.checkout.toast.draftInvoiceCreated.split(
    '{{number}}',
  )[0]
  await expect(page.getByText(draftToastPrefix)).toBeVisible({
    timeout: 60_000,
  })
}

export async function issueCheckoutDraftInvoice(page: Page, testInfo?: TestInfo) {
  const issueResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/invoices/') &&
      response.url().endsWith('/issue') &&
      response.request().method() === 'PATCH',
    { timeout: 120_000 },
  )
  await page.getByRole('button', { name: DE_FULLSTACK_WORKSHOP.checkoutSummary.issue }).click()
  // AUT-2024: the issue button only opens the confirmation; the dialog confirm sends PATCH /issue.
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByText(DE_FULLSTACK_WORKSHOP.issueConfirm.finalNote)).toBeVisible()
  await testInfo?.attach('workshop-issue-confirm-de', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await dialog.getByRole('button', { name: DE_FULLSTACK_WORKSHOP.checkoutSummary.issue }).click()
  const response = await issueResponse
  expect(response.ok()).toBeTruthy()
  const invoice = (await response.json()) as {
    id: string
    total_net: string
    total_tax: string
    total_gross: string
  }
  const issuedToastPrefix = DE_FULLSTACK_WORKSHOP.checkout.toast.invoiceIssued.split(
    '{{number}}',
  )[0]
  await expect(page.getByText(issuedToastPrefix)).toBeVisible()
  return invoice
}

export async function switchToEnglishViaAccountMenu(page: Page) {
  const englishOption = page.getByTestId('language-option-en')
  if (!(await englishOption.isVisible())) {
    await page.getByRole('button', { name: /@/ }).first().click()
  }
  await englishOption.click()
  // The menu closes only after the language is applied and saved; navigating earlier reloads in German.
  await expect(englishOption).toBeHidden()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
}

export const EN_WORKSHOP = workshopEn
export const EN_CHECKOUT = workshopEn.checkout
