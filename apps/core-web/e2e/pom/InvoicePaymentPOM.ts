import type { Locator, Page } from '@playwright/test'

/**
 * The money on the invoice page: the payment steps, the booked payments and the amounts. A payment step stands in the
 * payment card, or in the bar at the end while it is the main button of the page. `RecordPagePOM` sees only the second.
 */
export class InvoicePaymentPOM {
  readonly card: Locator
  /** The rows of the booked payments, newest first. */
  readonly rows: Locator
  /** The button of the cash and card form. */
  readonly record: Locator

  private readonly page: Page

  constructor(page: Page) {
    this.page = page
    this.card = page.getByTestId('invoice-payment-card')
    this.rows = this.card.getByTestId('invoice-payment-row')
    this.record = this.step('invoice.recordSettlement')
  }

  /** The line of an amount with its label: in the bar at the end, on a phone in the card "Beträge". */
  amount(label: string | RegExp): Locator {
    const places = this.page.getByTestId('document-totals').or(this.page.getByTestId('invoice-amounts'))
    const text = typeof label === 'string' ? places.getByText(label, { exact: true }) : places.getByText(label)
    return text.filter({ visible: true }).locator('..')
  }

  /** The payment step, wherever it stands. */
  step(actionId: string): Locator {
    return this.card.or(this.page.getByTestId('document-totals')).locator(`[data-action-id="${actionId}"]`)
  }
}
