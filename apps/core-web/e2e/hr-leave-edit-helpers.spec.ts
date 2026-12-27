import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ME_ID, isoDaysFromNow, mockPlannedOrders, mockHrLeave, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/**
 * AUT-2390: the edit form has the helpers of the booking dialog: the end follows the start, a range over
 * New Year is offered as "Aufteilen und speichern", planned orders and missing holidays are announced.
 * Dates are relative to today, so no calendar date is hardcoded.
 */
const ownStart = isoDaysFromNow(14)
const nextYear = Number(ownStart.slice(0, 4)) + 1
const newYearEnd = `${nextYear}-01-05`
const deDay = (iso: string) => iso.split('-').reverse().join('.')
/** First Monday to Friday from `days` on: a booking of a single weekend day has no working day to save. */
const weekdayFromNow = (days: number) => {
  const iso = isoDaysFromNow(days)
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay()
  return day === 6 || day === 0 ? isoDaysFromNow(days + (day === 6 ? 2 : 1)) : iso
}

const plannedOrder = (date: string) => ({
  orderId: 'order-49',
  orderNumber: 'WO-2026-0049',
  siteName: 'Wien',
  otherSite: false,
  scheduledStartAt: `${date}T07:00:00.000Z`,
  scheduledEndAt: `${date}T09:00:00.000Z`,
})

async function openEdit(page: import('@playwright/test').Page, state: HrLeaveMockState, planned: Array<ReturnType<typeof plannedOrder>> = []) {
  await mockHrLeave(page, state, 'own')
  await mockPlannedOrders(page, planned)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByText(`${deDay(ownStart)} – ${deDay(isoDaysFromNow(16))}`).first().click()
  await page.getByRole('button', { name: 'Bearbeiten' }).click()
  await expect(page.getByTestId('leave-booking-edit-form')).toBeVisible()
}

for (const [width, height] of [[1280, 800], [375, 812]] as const) {
  test(`AUT-2390: WHEN the start is set behind the end THEN the end follows and saving stays possible (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
    const errors = trackErrors(page)
    await openEdit(page, state)

    const later = weekdayFromNow(20)
    await page.locator('#leave-edit-start').fill(later)
    await expect(page.locator('#leave-edit-end')).toHaveValue(deDay(later))
    await expect(page.getByText('Ende liegt vor Beginn.')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled()
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-edit-end-follows-start-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-2390: WHEN the end is set before the start THEN the field hint shows and saving is blocked with its reason', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  await openEdit(page, state)

  await page.locator('#leave-edit-end').fill(isoDaysFromNow(10))
  await expect(page.locator('#leave-edit-end-error')).toHaveText('Ende liegt vor Beginn.')
  const save = page.getByRole('button', { name: 'Speichern', exact: true })
  await expect(save).toBeDisabled()
  await expect(page.getByTestId('disabled-reason')).toHaveText('Ende darf nicht vor dem Beginn liegen.')
  expect(state.patched).toBeUndefined()
  await testInfo.attach('hr-leave-edit-end-before-start-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2390: WHEN the end is moved over New Year THEN "Aufteilen und speichern" saves both years in one step', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  const errors = trackErrors(page)
  await openEdit(page, state)

  await page.locator('#leave-edit-end').fill(newYearEnd)
  await expect(page.getByTestId('leave-year-split')).toHaveText(`Wird auf ${nextYear - 1} und ${nextYear} aufgeteilt.`)
  await testInfo.attach('hr-leave-edit-year-split-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: 'Aufteilen und speichern' }).click()

  await expect(page.getByTestId('leave-booking-edit-form')).toBeHidden()
  expect(state.patched).toEqual([{ startOn: ownStart, endOn: `${nextYear - 1}-12-31`, note: 'Reise', leaveType: 'VACATION', dayPart: 'FULL' }])
  expect(state.created).toEqual([{ employeeId: ME_ID, leaveType: 'VACATION', startOn: `${nextYear}-01-01`, endOn: newYearEnd, note: 'Reise' }])
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-edit-year-split-saved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-3104: WHEN the type is changed and saved THEN the form previews the days and a toast names person and range', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  const errors = trackErrors(page)
  await openEdit(page, state)

  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Buchung ändern: Werner Leiter' })).toBeVisible()
  await expect(page.getByTestId('leave-preview')).toContainText('Rest')
  const type = page.getByLabel('Art', { exact: true })
  await expect.poll(async () => Math.round((await type.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await testInfo.attach('hr-leave-edit-form-preview-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await type.selectOption('SICK')
  await expect(page.getByTestId('leave-preview')).toHaveCount(0)
  await page.getByRole('button', { name: /^(Aufteilen und )?speichern$/i }).click()

  await expect(page.getByText(new RegExp(`^Gespeichert: Werner Leiter, ${deDay(ownStart)}`))).toBeVisible()
  expect(state.patched?.[0]).toMatchObject({ leaveType: 'SICK' })
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-edit-saved-toast-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2390: WHEN the start moves onto a day with a planned order THEN the warning names the order', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const state: HrLeaveMockState = { cancelled: false, cancelStatus: 200, from: '' }
  const orderDay = isoDaysFromNow(12)
  await openEdit(page, state, [plannedOrder(orderDay)])

  await page.locator('#leave-edit-start').fill(isoDaysFromNow(11))
  const hint = page.getByTestId('leave-planned-orders')
  await expect(hint).toContainText('WO-2026-0049')
  // Around New Year the range crosses the year and the save button reads "Aufteilen und speichern".
  await expect(page.getByRole('button', { name: /^(Aufteilen und )?speichern$/i })).toBeEnabled()
  await testInfo.attach('hr-leave-edit-planned-orders-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2390: WHEN the edited range has no planned order THEN no warning shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openEdit(page, { cancelled: false, cancelStatus: 200, from: '' })
  await expect(page.getByTestId('leave-planned-orders')).toHaveCount(0)
  await testInfo.attach('hr-leave-edit-no-planned-orders-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2390: WHEN the holiday list is empty THEN the edit form announces the missing holidays', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openEdit(page, { cancelled: false, cancelStatus: 200, from: '' })
  await expect(page.getByTestId('leave-booking-edit-form').getByText(/keine Feiertage hinterlegt/)).toBeVisible()
  await testInfo.attach('hr-leave-edit-missing-holidays-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
