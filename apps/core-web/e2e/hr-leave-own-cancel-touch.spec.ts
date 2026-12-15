import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { isoDaysFromNow, mockHrLeave, trackErrors } from './fixtures/hr-leave'

/**
 * AUT-1418: own future leave can be cancelled without a right click: "…" menu in the row and the button
 * in the detail, reachable on a touch tablet (768px) with 44px targets.
 */
test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } })

const myLeaveSection = (page: Page) => page.locator('section[aria-labelledby=my-leave-heading]')

test('AUT-1418: WHEN a row is tapped on a touch tablet THEN the detail offers a 44px "Stornieren" that cancels', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().tap()
  const detail = page.getByTestId('leave-booking-details')
  await expect(detail).toContainText('Reise')
  const cancel = page.getByRole('button', { name: 'Stornieren' })
  expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await testInfo.attach('hr-leave-own-detail-cancel-de-768', { body: await page.screenshot(), contentType: 'image/png' })

  await cancel.tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(detail).toBeHidden()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-own-detail-cancelled-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1418: WHEN the row "…" menu is tapped THEN "Stornieren" is reachable without right click', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  const trigger = myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen', exact: true })
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await trigger.tap()
  await expect(page.getByRole('menuitem', { name: 'Stornieren' })).toBeVisible()
  await testInfo.attach('hr-leave-own-row-menu-de-768', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  await expect(myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('AUT-1418: WHEN the cancel request fails THEN an error toast shows and the booking stays', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 403, from: '' }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  const toast = page.locator('[data-sonner-toast]')
  await expect(toast).toContainText('Sie haben keine Berechtigung für diese Aktion.')
  await expect(toast).toBeVisible()
  await expect(myLeaveSection(page)).toContainText('Gebucht')
  expect(errors.filter((error) => !/^403 .*\/api\/hr\/leave\/.*\/cancel$/.test(error) && !error.includes('403 (Forbidden)'))).toEqual([])
  await testInfo.attach('hr-leave-own-cancel-error-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

const germanDate = (iso: string) => iso.split('-').reverse().join('.')

test('AUT-1430: WHEN "Stornieren" is chosen THEN the question names employee, period and days and the optional reason is stored and shown in the detail', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, from: '', cancelReason: undefined as string | undefined }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(
    `Urlaub von Werner Leiter, ${germanDate(isoDaysFromNow(14))}–${germanDate(isoDaysFromNow(16))} (2,1 Tage) stornieren? Die Tage werden dem Resturlaub gutgeschrieben.`,
  )
  await dialog.getByLabel('Grund (optional)').fill('Termin verschoben')
  await testInfo.attach('hr-leave-cancel-question-de-768', { body: await page.screenshot(), contentType: 'image/png' })

  await dialog.getByRole('button', { name: 'Stornieren' }).tap()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  expect(state.cancelReason).toBe('Termin verschoben')

  await myLeaveSection(page).locator('tbody tr').first().tap()
  await expect(page.getByTestId('leave-cancel-reason')).toHaveText('Termin verschoben')
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-cancel-reason-detail-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1430: WHEN the reason is left empty THEN the booking is cancelled without a reason and the detail shows none', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, from: '', cancelReason: undefined as string | undefined }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await myLeaveSection(page).locator('tbody tr').first().getByRole('button', { name: 'Aktionen', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
  await expect(myLeaveSection(page)).toContainText('Storniert')
  expect(state.cancelReason).toBeUndefined()

  await myLeaveSection(page).locator('tbody tr').first().tap()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await expect(page.getByTestId('leave-cancel-reason')).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-cancel-no-reason-detail-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})

test.describe('AUT-2394: phone cards', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('AUT-2394: WHEN own leave is shown on a phone THEN each card has one 44px "…" menu, status and note', async ({ page }, testInfo) => {
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'own')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const card = myLeaveSection(page).locator('li[data-table-row]').first()
    await expect(card).toContainText('Gebucht')
    await expect(card).toContainText('Reise')
    const menus = card.locator('button[aria-haspopup=menu]')
    await expect(menus).toHaveCount(1)
    expect((await menus.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('hr-leave-own-card-one-menu-de-390', { body: await page.screenshot(), contentType: 'image/png' })

    await menus.tap()
    await page.getByRole('menuitem', { name: 'Stornieren' }).tap()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).tap()
    await expect(card).toContainText('Storniert')
    await expect(card.locator('button[aria-haspopup=menu]')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('hr-leave-own-card-cancelled-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
