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

/** Opens the details of a line: discount, VAT, where its time comes from and the rarer steps of a part. */
export async function openLineDetails(page: Page, lineName: string, copy = deWorkshop.taskLineEditor) {
  const menu = await openMenu(page, copy.lineMenu.replace('{{name}}', lineName))
  await menu.getByRole('menuitem', { name: copy.showDetails, exact: true }).click()
}

/** After issuing the billing closes: the invoice stands in its card and the main action opens it. */
export async function expectIssuedInvoice(page: Page, invoice: { id: string; number: string }, copy: Pick<typeof deWorkshop, 'checkout' | 'costBearers'> = deWorkshop) {
  const link = page.getByRole('link', { name: copy.costBearers.invoice.replace('{{number}}', invoice.number), exact: true })
  await expect(link).toHaveAttribute('href', `/sales/invoices/${invoice.id}`)
  await expect(page.getByTestId('workshop-order-main-action').getByRole('button', { name: copy.checkout.openInvoice, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: copy.checkout.close, exact: true })).toHaveCount(0)
  // The button that was pressed is gone with the panel: the keyboard goes on at a live element.
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false)
}

/** Unfolds the notices under the facts of the order; closed they are one line. */
export async function openOrderNotices(page: Page) {
  await page.getByTestId('document-notices').getByRole('button', { expanded: false }).click()
}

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
