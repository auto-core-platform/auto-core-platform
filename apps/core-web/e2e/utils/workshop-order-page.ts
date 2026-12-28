import { expect, type Page } from '@playwright/test'
import deCommon from '../../../../locales/de/common.json' with { type: 'json' }
import deEnums from '../../../../locales/de/enums.json' with { type: 'json' }
import deWorkshop from '../../../../locales/de/workshop.json' with { type: 'json' }

/** The status badge of a task, which opens the choice of its status. */
export const taskStatusPicker = (page: Page, taskId = 'TASK-1') => page.getByTestId(`task-status-picker-${taskId}`)

/** Sets a task to "Erledigt" (or another status) at its status badge. */
export async function setTaskStatus(page: Page, taskId = 'TASK-1', status = deEnums.status.DONE) {
  await taskStatusPicker(page, taskId).click()
  await page.getByRole('option', { name: status, exact: true }).click()
}

async function openMenu(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** "⋯" of the order header: every step that is neither the main action, a status nor a document. */
export const openOrderMenu = (page: Page, label = deCommon.peek.moreActions) => openMenu(page, label)

/** "Belege" of the order header: job card and check-in protocol. */
export const openDocumentsMenu = (page: Page, label = deWorkshop.orderPage.documents) => openMenu(page, label)

/** "⋯" of a task: what is not needed at every task, such as deleting it. */
export const openTaskMenu = (page: Page, title: string, label = deWorkshop.taskList.taskMenu) =>
  openMenu(page, label.replace('{{title}}', title))

/** "⋯" of an estimate version: new version, PDF, changed decision, copy and discard. */
export const openEstimateVersionMenu = (page: Page, version: number, label = deWorkshop.estimateCard.versionMenu) =>
  openMenu(page, label.replace('{{version}}', String(version)))

/** Adds a note of the given kind in the notes card; its editor is open afterwards. */
export async function addOrderNote(page: Page, kind: string) {
  const menu = await openMenu(page, deWorkshop.orderPage.side.addNote)
  await menu.getByRole('menuitem', { name: kind, exact: true }).click()
}

/** Unfolds "Weitere Angaben": appointment, call back number, limits and VIN. */
export async function openMoreDetails(page: Page) {
  const details = page.getByTestId('order-more-details')
  await details.locator('summary').click()
  return details
}

/** Opens the billing of an order that is not finished yet, where the footer offers "Fertigmelden" instead. */
export async function openBillingFromStatus(page: Page, label = deWorkshop.statusMenu.billing) {
  await page.getByTestId('order-status-trigger').click()
  await page.getByTestId('order-status-menu').getByRole('menuitem', { name: label, exact: true }).click()
}
