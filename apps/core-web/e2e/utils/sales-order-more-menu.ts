import type { Page } from '@playwright/test'
import deSales from '../../../../locales/de/sales.json' with { type: 'json' }

type SalesCopy = { orders: { detail: { moreActions: string } } }

/** Opens "⋯" of the order header (AUT-4719) and returns the menu with every step but the next one. */
export async function openOrderMenu(page: Page, sales: SalesCopy = deSales) {
  await page.getByRole('button', { name: sales.orders.detail.moreActions, exact: true }).click()
  return page.getByRole('menu')
}
