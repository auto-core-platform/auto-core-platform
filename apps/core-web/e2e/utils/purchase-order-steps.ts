import { expect, type Page } from '@playwright/test'
import deCommon from '../../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../../locales/de/finance.json' with { type: 'json' }

/** Where a step of the purchase order page stands: at the status badge or in "⋯". */
type StepMenu = 'status' | 'more'

const [statusMenuPrefix] = deFinance.purchaseOrders.detail.statusMenu.split('{{status}}')

/** The button of a menu; it is missing while the menu has no step to offer. */
export const orderMenuButton = (page: Page, menu: StepMenu) =>
  page.getByRole('button', menu === 'status' ? { name: new RegExp(`^${statusMenuPrefix}`) } : { name: deCommon.peek.moreActions, exact: true })

export async function openOrderMenu(page: Page, menu: StepMenu) {
  await orderMenuButton(page, menu).click()
  const entries = page.getByRole('menu')
  await expect(entries).toBeVisible()
  return entries
}

export async function chooseOrderStep(page: Page, menu: StepMenu, name: string) {
  const entries = await openOrderMenu(page, menu)
  await entries.getByRole('menuitem', { name, exact: true }).click()
}

/** The one main button, in the bar with the totals. */
export const orderMainButton = (page: Page) => page.getByTestId('document-totals').getByRole('button')

/** An open order that offers no step at all: the bar with the totals is there, but no button and neither menu. */
export async function expectNoOrderSteps(page: Page) {
  await expect(page.getByTestId('document-totals')).toBeVisible()
  await expect(orderMainButton(page)).toHaveCount(0)
  await expect(orderMenuButton(page, 'status')).toHaveCount(0)
  await expect(orderMenuButton(page, 'more')).toHaveCount(0)
}
