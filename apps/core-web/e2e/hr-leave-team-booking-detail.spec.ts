import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ME_ID, OTHER_ID, REMAINING_AFTER, REMAINING_AFTER_EDIT, REMAINING_BEFORE, isoDaysFromNow, json, mockHrLeave, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/**
 * AUT-1416: a booked cell of another employee in the team calendar opens the booking detail;
 * admins cancel it there (with confirm), roles without the right see the detail without actions.
 */
const PALETTE_INPUT = 'Teile, Kunden, Fahrzeuge, Aufträge oder Befehle suchen'
const bookedCell = (page: Page, state: HrLeaveMockState) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from}`)

/** Below lg the calendar shows one week (AUT-1431): page back to the week that holds the booking. */
async function showBookedWeek(page: Page, state: HrLeaveMockState) {
  await expect(page.getByTestId('team-leave-week-range')).toBeVisible()
  await expect(page.getByText('Florian Brandl').first()).toBeVisible()
  const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
  while ((await previousWeek.count()) > 0 && (await previousWeek.isEnabled()) && !(await bookedCell(page, state).count())) {
    await previousWeek.click()
  }
}

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1416: WHEN an admin opens a foreign booked cell and cancels THEN the calendar cell is free again (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'team')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await expect(page.getByTitle(new RegExp(`^Rest \\d{4}: ${REMAINING_BEFORE} Min\\.$`))).toBeVisible()

    if (width < 1024) await showBookedWeek(page, state)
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
    await expect(page.getByTitle(new RegExp(`^Rest \\d{4}: ${REMAINING_AFTER} Min\\.$`))).toBeVisible()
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
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0)
  await testInfo.attach('hr-leave-edit-hidden-sales-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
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
  await expect(palette.locator('[data-action-id="hrLeave.edit"]')).toBeVisible()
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
  await expect(palette.locator('[data-action-id="hrLeave.edit"]')).toHaveCount(0)
})

// AUT-1417: edit an own booking in "Mein Urlaub" (start and end are relative to today, so no calendar date is hardcoded).
const deDate = (iso: string) => iso.split('-').reverse().join('.')
const ownRange = (end: string) => `${deDate(isoDaysFromNow(14))} – ${deDate(end)}`
/** The date range text exists in the desktop table and in the phone list. */
const ownRow = (page: Page, end = isoDaysFromNow(16)) => page.getByText(ownRange(end)).first()

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1417: WHEN an admin extends an own booking by one day THEN the row and the Rest update (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'own')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')
    await expect(page.getByTitle(new RegExp(`^Rest \\d{4}: ${REMAINING_BEFORE} Min\\.$`))).toBeVisible()

    await ownRow(page).click()
    const edit = page.getByRole('button', { name: 'Bearbeiten' })
    await expect(edit).toBeVisible()
    expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(width < 640 ? 44 : 30)
    await testInfo.attach(`hr-leave-edit-detail-actions-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await edit.click()
    await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
    await expect(page.getByText('Urlaubsbuchung ändern.')).toBeVisible()
    await testInfo.attach(`hr-leave-edit-form-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    const newEnd = isoDaysFromNow(17)
    await page.locator('#leave-edit-end').fill(newEnd)
    await page.locator('#leave-edit-note').fill('Verlängert')
    await page.getByRole('button', { name: 'Speichern' }).click()

    await expect(page.getByTestId('leave-booking-edit-form')).toBeHidden()
    await expect(page.getByTitle(new RegExp(`^Rest \\d{4}: ${REMAINING_AFTER_EDIT} Min\\.$`))).toBeVisible()
    await expect(ownRow(page, newEnd)).toBeVisible()
    if (width >= 640) await expect(page.getByText('Verlängert').first()).toBeVisible()
    // The team calendar shows the extended day as booked (the month is navigated when the new end falls into the next one).
    const endCell = page.getByTestId(`leave-cell-${ME_ID}-${newEnd}`)
    if (width >= 1024) {
      if (newEnd.slice(0, 7) !== state.from.slice(0, 7)) await page.locator('[data-action-id="hrLeave.nextMonth"]').click()
    } else {
      // Below lg the calendar shows one week (AUT-1431): page forward, into the next month when the month's last week is reached.
      const nextWeek = page.getByRole('button', { name: 'Nächste Woche' })
      for (let i = 0; i < 12 && !(await endCell.count()); i += 1) {
        if (await nextWeek.isEnabled()) await nextWeek.click()
        else await page.locator('[data-action-id="hrLeave.nextMonth"]').click()
      }
    }
    await endCell.scrollIntoViewIfNeeded()
    await expect(endCell).toContainText('Gebucht')
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-edit-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1417: WHEN the update is rejected THEN the error shows and the form stays open', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '', patchStatus: 400 }
  await mockHrLeave(page, state, 'own')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await ownRow(page).click()
  await page.getByRole('button', { name: 'Bearbeiten' }).click()
  await page.getByRole('button', { name: 'Speichern' }).click()

  await expect(page.getByRole('alert').filter({ hasText: 'Ende liegt vor Beginn.' })).toBeVisible()
  await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
  await testInfo.attach('hr-leave-edit-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1417: WHEN a cancelled booking is opened THEN there is no edit action', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '', status: 'CANCELLED' }
  await mockHrLeave(page, state, 'own')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await ownRow(page).click()
  await expect(page.getByTestId('leave-booking-details')).toContainText('Reise')
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0)
  await testInfo.attach('hr-leave-edit-hidden-cancelled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-1417: WHEN the own booking is open THEN Cmd+K offers Bearbeiten and opens the form', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'own')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await ownRow(page).click()
  await expect(page.getByTestId('leave-booking-details')).toBeVisible()
  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  await expect(paletteInput).toBeVisible()
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  const editItem = palette.locator('[data-action-id="hrLeave.edit"]')
  await expect(editItem).toBeVisible()
  await expect(editItem).toContainText('Urlaubsbuchung')
  await expect(editItem).not.toContainText('Stornieren')
  await testInfo.attach('hr-leave-edit-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

  await editItem.click()
  await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
})

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-1427: WHEN the team calendar pages on THEN "Mein Urlaub" and the badge keep their year; the own picker changes it (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'team')
    const years: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) => {
      years.push(new URL(route.request().url()).searchParams.get('year') ?? '')
      return route.fulfill(json({ year: Number(years.at(-1)), allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: REMAINING_BEFORE, bookings: [] }))
    })
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const yearLabel = page.getByTestId('leave-year')
    await expect(yearLabel).toHaveText(/^\d{4}$/)
    const year = Number(await yearLabel.textContent())
    await expect(page.getByRole('heading', { name: `Mein Urlaub ${year}` })).toBeVisible()
    await expect(page.getByTitle(new RegExp(`^Rest ${year}: `))).toBeVisible()

    // 12 months forward in the team calendar always crosses a year boundary.
    const next = page.getByRole('region', { name: 'Teamurlaub' }).getByRole('button', { name: 'Weiter' })
    for (let i = 0; i < 12; i += 1) await next.click()
    await expect(yearLabel).toHaveText(String(year))
    await expect(page.getByRole('heading', { name: `Mein Urlaub ${year}` })).toBeVisible()
    await expect(page.getByTitle(new RegExp(`^Rest ${year}: `))).toBeVisible()
    expect(new Set(years)).toEqual(new Set([String(year)]))
    await page.getByRole('heading', { name: `Mein Urlaub ${year}` }).scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-leave-own-year-kept-after-team-paging-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    const nextYear = page.getByRole('button', { name: 'Nächstes Jahr' })
    expect((await nextYear.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 32)
    await nextYear.click()
    await expect(yearLabel).toHaveText(String(year + 1))
    await expect(page.getByRole('heading', { name: `Mein Urlaub ${year + 1}` })).toBeVisible()
    await expect(page.getByTitle(new RegExp(`^Rest ${year + 1}: `))).toBeVisible()
    expect(errors).toEqual([])
    await page.getByRole('heading', { name: `Mein Urlaub ${year + 1}` }).scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-leave-own-year-picker-next-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-1427: WHEN a role without the team calendar opens the page THEN the own year picker is still there', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' }, 'team')
  await new AutoCorePage(page, '').navigate('/hr/leave')

  await expect(page.getByTestId('leave-year')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Teamurlaub' })).toHaveCount(0)
  await testInfo.attach('hr-leave-own-year-picker-no-team-right-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
