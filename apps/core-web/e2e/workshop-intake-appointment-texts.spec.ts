import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockCustomer, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-3906: taking over an appointment keeps the reported issue and the internal note from the phone call. */
const ORDER_ID = 'order-texts-3906'
const ORDER_NUMBER = 'WO-2026-0091'
const oi = deWorkshop.orderIntake
const ISSUE = 'Klappern vorne rechts, Heckscheibenheizung'
const NOTE = 'Kulanz vom Chef zugesagt'

const customer = createMockCustomer({ id: 'cust-3906' })
const vehicle = { ...createMockVehicle({ plate: 'W-3906A' }), customer }
const appointment = (texts: { reported_issue: string | null; notes: string | null }) =>
  createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: ORDER_NUMBER,
    status: 'SCHEDULED',
    vehicle_id: vehicle.id,
    customer_id: customer.id,
    scheduled_start_at: new Date(Date.now() + 2 * 24 * 3_600_000).toISOString(),
    ...texts,
  } as never)

/** Opens the accept dialog of the appointment on a phone; `changed` is what a colleague saved before the first create. */
async function openDialog(
  page: Page,
  texts: { reported_issue: string | null; notes: string | null },
  changed?: { reported_issue: string; notes: string },
  expected?: ExpectedApiError,
) {
  const posted: Record<string, unknown>[] = []
  const errors = trackErrors(page, expected)
  let current = texts
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: ORDER_NUMBER, status: 'SCHEDULED', tasks: [] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill({ json: vehicle }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill({ json: customer }))
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { data: [appointment(current)], meta: { total: 1, page: 1, limit: 50, pageCount: 1 } } })
    }
    posted.push(route.request().postDataJSON() as Record<string, unknown>)
    if (changed && posted.length === 1) {
      current = changed
      return route.fulfill({ status: 409, json: { statusCode: 409, code: 'SCHEDULED_ORDER_TEXT_CHANGED', message: 'changed' } })
    }
    return route.fulfill({ status: 201, json: createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE' }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) => route.fulfill({ json: { data: { vehicles: [], customers: [] } } }))
  await page.setViewportSize({ width: 375, height: 812 })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByTestId('workshop-order-accept').click()
  const dialog = page.getByRole('dialog', { name: oi.titleTakeScheduled })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('45000')
  await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
  return {
    posted,
    errors,
    dialog,
    issue: page.getByRole('textbox', { name: oi.notesLabel }),
    note: page.getByRole('textbox', { name: oi.internalNote }),
  }
}

test.describe('AUT-3906: Termintexte bei der Fahrzeugannahme', () => {
  test('WHEN the appointment is accepted THEN both texts are prefilled and untouched ones are not overwritten', async ({ page }, testInfo) => {
    const { posted, errors, dialog, issue, note } = await openDialog(page, { reported_issue: ISSUE, notes: NOTE })
    await expect(issue).toHaveValue(ISSUE)
    await expect(note).toHaveValue(NOTE)
    await expectNoPageScroll(page)
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut3906-prefilled-texts-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: oi.takeOrder, exact: true }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).not.toHaveProperty('reportedIssue')
    expect(posted[0]).not.toHaveProperty('notes')
    expect(errors).toEqual([])
  })

  test('WHEN the advisor adds text THEN old and new text are saved together', async ({ page }, testInfo) => {
    const { posted, errors, dialog, issue } = await openDialog(page, { reported_issue: ISSUE, notes: NOTE })
    await issue.fill(`${ISSUE}\nes klopft`)
    await testInfo.attach('aut3906-added-text-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.takeOrder, exact: true }).click()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).toMatchObject({ reportedIssue: `${ISSUE}\nes klopft`, expectedReportedIssue: ISSUE })
    expect(errors).toEqual([])
  })

  test('WHEN switched to a new order THEN the prefill is emptied and returns on switching back', async ({ page }, testInfo) => {
    const { errors, dialog, issue, note } = await openDialog(page, { reported_issue: ISSUE, notes: NOTE })
    await dialog.getByRole('radio', { name: oi.scheduled.separate }).check()
    await expect(issue).toHaveValue('')
    await expect(note).toHaveValue('')
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut3906-new-order-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('radio', { name: oi.scheduled.take }).check()
    await expect(issue).toHaveValue(ISSUE)
    await expect(note).toHaveValue(NOTE)
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut3906-take-again-restored-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the appointment has no texts THEN the fields are empty', async ({ page }, testInfo) => {
    const { errors, issue, note } = await openDialog(page, { reported_issue: null, notes: null })
    await expect(issue).toHaveValue('')
    await expect(note).toHaveValue('')
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut3906-no-texts-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN a colleague changed the appointment THEN the advisor is told and both texts are kept', async ({ page }, testInfo) => {
    const { posted, errors, dialog, issue, note } = await openDialog(
      page,
      { reported_issue: ISSUE, notes: NOTE },
      { reported_issue: `${ISSUE}, Wischer`, notes: NOTE },
      { status: 409, urlSuffix: '/api/workshop/orders' },
    )
    await issue.fill(`${ISSUE}\nes klopft`)
    await dialog.getByRole('button', { name: oi.takeOrder, exact: true }).click()
    await expect(dialog.getByText(deErrors.codes.SCHEDULED_ORDER_TEXT_CHANGED)).toBeVisible()
    await expect(issue).toHaveValue(`${ISSUE}, Wischer\nes klopft`)
    await expect(note).toHaveValue(NOTE)
    await testInfo.attach('aut3906-colleague-change-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach('aut3906-colleague-change-kept-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: oi.takeOrder, exact: true }).click()
    await expect.poll(() => posted.length).toBe(2)
    expect(posted[1]).toMatchObject({
      reportedIssue: `${ISSUE}, Wischer\nes klopft`,
      expectedReportedIssue: `${ISSUE}, Wischer`,
    })
    expect(errors).toEqual([])
  })
})
