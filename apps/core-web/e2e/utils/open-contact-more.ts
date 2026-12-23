import { expect, type Page } from '@playwright/test'
import { DE_CUSTOMERS } from '../helpers/de-customers'

/** Below lg the customer contact card keeps its secondary fields behind "Mehr" (AUT-2837); on desktop this does nothing. */
export async function openContactMore(page: Page, label: string = DE_CUSTOMERS.detail.contactMore) {
  const card = page.getByTestId('customer-contact-card')
  await expect(card).toBeVisible()
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  await card.getByRole('button', { name: label, exact: true }).click()
}
