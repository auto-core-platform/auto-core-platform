import { expect, type Page } from '@playwright/test'
import deSales from '../../../../locales/de/sales.json' with { type: 'json' }

type SalesCopy = {
  orders: { detail: { moreActions: string; changeStatus: string; lineMenu: string }; create: { removeLineAction: string } }
}

async function openMenu(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name, exact: typeof name === 'string' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** Opens "⋯" of the order header (AUT-4719): every step that is neither the main action of the page nor a status. */
export const openOrderMenu = (page: Page, sales: SalesCopy = deSales) => openMenu(page, sales.orders.detail.moreActions)

/** Name of the button at the status badge, whatever the status is: "Status: Bestätigt, ändern". */
export function statusButtonName(sales: SalesCopy = deSales) {
  const [before, after] = sales.orders.detail.changeStatus.split('{{status}}')
  return new RegExp(`^${before}.+${after}$`)
}

/** Opens the menu at the status badge (AUT-4741): the next status and cancelling. */
export const openStatusMenu = (page: Page, sales: SalesCopy = deSales) => openMenu(page, statusButtonName(sales))

/** Opens "⋯" of the line with this description (AUT-4741): VAT rate, putting parts back, removing it. */
export function openLineMenu(page: Page, description: string, sales: SalesCopy = deSales) {
  const [, suffix] = sales.orders.detail.lineMenu.split('{{label}}')
  return openMenu(page, new RegExp(`${description}.*${suffix}`))
}

export async function removeLine(page: Page, description: string, sales: SalesCopy = deSales) {
  const menu = await openLineMenu(page, description, sales)
  await menu.getByRole('menuitem', { name: sales.orders.create.removeLineAction, exact: true }).click()
}
