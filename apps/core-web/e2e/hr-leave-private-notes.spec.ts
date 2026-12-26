import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  addIsoDays,
  BOOKING_ID,
  json,
  leaveBooking,
  ME_ID,
  mockBookablePreview,
  mockPlannedOrders,
  mockHrLeave,
  openTeamLeave,
  OTHER_ID,
  trackErrors,
  type HrLeaveMockState,
} from './fixtures/hr-leave'

/**
 * AUT-3097 / AUT-3096: In the team calendar, roles without leave-management rights (e.g. SALES)
 * must not see foreign private notes, cancellation reasons, or rejection reasons on any
 * leave type (tooltip or detail), while their own notes remain visible.
 * The note field also states who can read it in DE and EN.
 */
const foreignCell = (page: Page, state: HrLeaveMockState) => page.getByTestId(`leave-cell-${OTHER_ID}-${state.from}`)
const ownCell = (page: Page, state: HrLeaveMockState) => page.getByTestId(`leave-cell-${ME_ID}-${addIsoDays(state.from, 1)}`)

async function showWeekContaining(page: Page, cell: ReturnType<Page['getByTestId']>) {
  await expect(page.getByTestId('team-leave-week-range')).toBeVisible()
  const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
  while ((await previousWeek.count()) > 0 && (await previousWeek.isEnabled()) && !(await cell.count())) {
    await previousWeek.click()
  }
}

async function setupTeamWithForeignAndOwn(page: Page): Promise<HrLeaveMockState> {
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const from = new URL(route.request().url()).searchParams.get('from') ?? state.from
    state.from = from
    const foreignAbsence = {
      ...leaveBooking('team', from, 'BOOKED', undefined, undefined, 'ABSENT'),
      id: BOOKING_ID,
      endOn: from,
      dayPart: 'MORNING',
      minutesCharged: 240,
      note: null,
      cancelReason: null,
      rejectReason: null,
    }
    const ownVacation = {
      ...leaveBooking('own', addIsoDays(from, 1), 'BOOKED'),
      id: '44444444-4444-4444-8444-444444444444',
      endOn: addIsoDays(from, 1),
      note: 'Familienurlaub',
    }
    return route.fulfill(json([foreignAbsence, ownVacation]))
  })
  return state
}

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-3097: WHEN SALES opens a colleague's booking THEN tooltip and detail only say Abwesend without note/reasons (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    const state = await setupTeamWithForeignAndOwn(page)
    const errors = trackErrors(page)

    await openTeamLeave(page, state)
    await expect(page.getByText('Florian Brandl').first()).toBeVisible()

    const colleague = foreignCell(page, state)
    if (width < 1024) await showWeekContaining(page, colleague)
    await colleague.scrollIntoViewIfNeeded()
    await expect(colleague).toBeVisible()
    await expect(colleague).toHaveAttribute('title', 'Abwesend')

    await colleague.click()
    const detail = page.getByTestId('leave-booking-details')
    await expect(detail).toBeVisible()
    await expect(detail).toContainText('Florian Brandl')
    await expect(detail.getByTestId('leave-booking-type')).toHaveText('Abwesend')
    await expect(detail.getByText('Notiz')).toHaveCount(0)
    await expect(detail.getByTestId('leave-cancel-reason')).toHaveCount(0)
    await expect(detail.getByTestId('leave-reject-reason')).toHaveCount(0)
    await testInfo.attach(`hr-leave-private-notes-foreign-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('Escape')
    await expect(detail).toBeHidden()

    if (width >= 1024) {
      const own = ownCell(page, state)
      await expect(own).toHaveAttribute('title', 'Familienurlaub')
      await own.click()
      await expect(detail).toContainText('Werner Leiter')
      await expect(detail).toContainText('Familienurlaub')
      await testInfo.attach('hr-leave-private-notes-own-detail-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    }

    expect(errors).toEqual([])
  })
}

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-3097: WHEN a user opens the leave booking form in DE THEN the note field names who can read it (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'own')
    await mockPlannedOrders(page)
    await mockBookablePreview(page)
    const errors = trackErrors(page)

    await new AutoCorePage(page, '').navigate('/hr/leave')
    await page.getByRole('button', { name: '+ Urlaub' }).first().click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const noteHint = dialog.getByText('Sichtbar für Sie und die Personalverwaltung.')
    await noteHint.scrollIntoViewIfNeeded()
    await expect(noteHint).toBeVisible()
    await expect(dialog.getByLabel('Notiz')).toHaveAccessibleDescription('Sichtbar für Sie und die Personalverwaltung.')
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-note-audience-hint-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-3097: WHEN a user opens the leave booking form in EN THEN the note field names who can read it (1280px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-active-role', 'SALES')
    window.localStorage.setItem('acp:ui-language', 'en')
  })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'own')
  await mockPlannedOrders(page)
  await mockBookablePreview(page)
  const errors = trackErrors(page)

  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: '+ Leave' }).first().click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const noteHint = dialog.getByText('Visible to you and HR management.')
  await noteHint.scrollIntoViewIfNeeded()
  await expect(noteHint).toBeVisible()
  await expect(dialog.getByLabel('Note')).toHaveAccessibleDescription('Visible to you and HR management.')
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-note-audience-hint-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
