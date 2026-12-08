import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { OTHER_ID, REMAINING_AFTER, REMAINING_BEFORE, mockHrLeave, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/**
 * AUT-1416: a booked cell of another employee in the team calendar opens the booking detail;
 * admins cancel it there (with confirm), roles without the right see the detail without actions.
 */
const PALETTE_INPUT = 'Teile, Kunden, Fahrzeuge, Aufträge oder Befehle suchen'
const bookedCell = (page: Page, state: HrLeaveMockState) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from}`)

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1416: WHEN an admin opens a foreign booked cell and cancels THEN the calendar cell is free again (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'team')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await expect(page.getByTitle(`Rest: ${REMAINING_BEFORE} Min.`)).toBeVisible()

    await bookedCell(page, state).scrollIntoViewIfNeeded()
    await expect(bookedCell(page, state)).toBeVisible()
    expect((await bookedCell(page, state).boundingBox())!.height).toBe(44)
    await bookedCell(page, state).click()

    const detail = page.getByTestId('leave-booking-details')
    await expect(detail).toContainText('Florian Brandl')
    await expect(detail).toContainText('Reise')
    // 1030 Min. at the 480 min fallback workday: shown in days, exact minutes only as tooltip.
    await expect(detail.getByText('Verrechnet (Tage)')).toBeVisible()
    await expect(detail.getByText('2,1 Tage')).toHaveAttribute('title', '1030 Min.')
    await testInfo.attach(`hr-leave-team-booking-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Stornieren' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
    await testInfo.attach(`hr-leave-team-booking-cancel-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Stornieren' }).click()

    await expect(detail).toBeHidden()
    await expect(bookedCell(page, state)).not.toContainText('Gebucht')
    await expect(page.getByTitle(`Rest: ${REMAINING_AFTER} Min.`)).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-team-booking-cancelled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1416: WHEN the cancel request fails THEN an error toast shows and the booking stays', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 403, from: '' }
  await mockHrLeave(page, state, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await page.getByRole('button', { name: 'Stornieren' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()

  await expect(page.locator('[data-sonner-toast]')).toContainText('Sie haben keine Berechtigung für diese Aktion.')
  await expect(bookedCell(page, state)).toContainText('Gebucht')
  await testInfo.attach('hr-leave-team-booking-cancel-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1416: WHEN a role without the right opens a foreign booked cell THEN the detail has no cancel action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toContainText('Florian Brandl')
  await expect(page.getByRole('button', { name: 'Stornieren' })).toHaveCount(0)
  await testInfo.attach('hr-leave-team-booking-detail-readonly-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1416: WHEN a booked cell is focused and Enter is pressed THEN the detail opens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).focus()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('leave-booking-details')).toContainText('Florian Brandl')
})

test('AUT-1416: WHEN the detail of a foreign booking is open THEN Cmd+K offers cancel for a manager only', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  await expect(paletteInput).toBeVisible()
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  const cancelItem = palette.locator('[data-action-id="hrLeave.cancel"]')
  await expect(cancelItem).toBeVisible()
  await testInfo.attach('hr-leave-team-booking-palette-cancel-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await cancelItem.click()
  await expect(page.getByRole('alertdialog')).toContainText('Diese Urlaubsbuchung wirklich stornieren?')
})

test('AUT-1416: WHEN a role without the right has the detail open THEN Cmd+K offers no cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await bookedCell(page, state).click()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  await expect(paletteInput).toBeVisible()
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  await expect(palette.locator('[data-action-id]').first()).toBeVisible()
  await expect(palette.locator('[data-action-id="hrLeave.cancel"]')).toHaveCount(0)
})
