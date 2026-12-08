import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockHrLeave, trackErrors } from './fixtures/hr-leave'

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
  await expect(page.getByRole('alertdialog')).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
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

test('AUT-1418: WHEN there is no booking THEN the empty table shows no row menu', async ({ page }, testInfo) => {
  const state = { cancelled: false, cancelStatus: 200, from: '', empty: true }
  await mockHrLeave(page, state, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(myLeaveSection(page).locator('tbody tr')).toHaveCount(1)
  await expect(myLeaveSection(page).getByRole('button', { name: 'Aktionen', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-own-empty-de-768', { body: await page.screenshot(), contentType: 'image/png' })
})
