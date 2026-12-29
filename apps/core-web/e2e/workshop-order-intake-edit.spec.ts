import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockJson, openIntakeNewVehicleDialog, shopFormValues } from './helpers/quick-register'
import { createMockBay, createMockCustomer, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { openMoreDetails } from './utils/workshop-order-page'

/** AUT-3909: callback number, approval limit, odometer and fuel level stay editable on the order until invoiced. */
const ORDER_ID = 'wo-intake-3909'
const header = deWorkshop.orderHeader
const copy = header.intakeValues

type Values = {
  status?: string
  callback_phone: string | null
  approval_limit_cents: number | null
  odometer: number | null
  fuel_level: number | null
  key_tag?: string | null
}

const COLUMNS = {
  keyTag: 'key_tag',
  callbackPhone: 'callback_phone',
  approvalLimitCents: 'approval_limit_cents',
  odometer: 'odometer',
  fuelLevel: 'fuel_level',
} as const

const EMPTY: Values = { callback_phone: null, approval_limit_cents: null, odometer: null, fuel_level: null }

async function openOrder(page: Page, initial: Values, patchStatus = 200) {
  const values: Values = { ...initial }
  const patches: Array<Record<string, unknown>> = []
  const history: unknown[] = []
  const order = () => ({
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-3909',
      status: 'INTAKE',
      customer: createMockCustomer({ first_name: 'Anna', last_name: 'Muster' }),
    }),
    ...values,
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ json: order() })
    const body = route.request().postDataJSON() as Record<string, unknown>
    patches.push(body)
    if (patchStatus !== 200) {
      return route.fulfill({ status: patchStatus, json: { statusCode: patchStatus, code: 'WORKSHOP_ORDER_ALREADY_INVOICED', message: 'Workshop order is already invoiced' } })
    }
    const changes = Object.entries(COLUMNS)
      .filter(([field]) => field in body)
      .map(([field, column]) => {
        const before = values[column]
        Object.assign(values, { [column]: body[field] })
        return { field, before: before === null ? null : String(before), after: body[field] === null ? null : String(body[field]) }
      })
    history.unshift({ id: `change-${history.length}`, occurredAt: new Date().toISOString(), actorName: 'Berta Beispiel', changes })
    return route.fulfill({ json: order() })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/intake-changes`), (route) => route.fulfill({ json: { data: history } }))
  await page.route(/\/api\/workshop\/orders\/last-odometer/, (route) =>
    route.fulfill({ json: { odometer: initial.odometer, recordedAt: null, orderNumber: null, source: 'ORDER' } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/measurements`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await openMoreDetails(page)
  return patches
}

/** Page errors, console errors and failed calls of the order itself; other panels of the page are not mocked here. */
function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/workshop/orders')) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

const value = (page: Page, field: keyof typeof COLUMNS) => page.getByTestId(`order-intake-value-${field}`)

async function enter(page: Page, field: keyof typeof COLUMNS, text: string) {
  await page.getByTestId(`order-intake-edit-${field}`).click()
  await page.getByTestId('order-intake-editor').locator('input').fill(text)
  await page.getByRole('button', { name: copy.save, exact: true }).click()
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-3909: intake values on the order', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a key tag is entered THEN it survives a reload and the list search finds the order by it (AUT-4041)', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const patches = await openOrder(page, EMPTY)
    let savedTag = ''
    const searches: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      const search = new URL(route.request().url()).searchParams.get('search') ?? ''
      searches.push(search)
      const hit = { ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3909' }), key_tag: savedTag }
      return route.fulfill({ json: createMockListResponse(search === savedTag ? [hit] : []) })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
      route.fulfill({ json: { count: 1, isCapped: false } }),
    )

    await enter(page, 'keyTag', 'Haken 12')
    await expect(value(page, 'keyTag')).toHaveText('Haken 12')
    expect(patches).toEqual([{ keyTag: 'Haken 12' }])
    savedTag = 'Haken 12'
    await page.reload()
    await expect(value(page, 'keyTag')).toHaveText('Haken 12')

    await new AutoCorePage(page, 'Orders').navigate('/workshop/orders')
    await page.getByPlaceholder(deWorkshop.orders.list.searchPlaceholder).fill(savedTag)
    await expect.poll(() => searches).toContain(savedTag)
    await expect(page.getByText(deWorkshop.orders.list.keyTag.replace('{{keyTag}}', savedTag))).toBeVisible()
    expect(errors).toEqual([])
    await shot(page, testInfo, 'aut4041-list-search-key-tag-de-375')
  })

  test('WHEN nothing was captured THEN each value says "Nicht gesetzt" with "Hinzufügen" and the history is empty', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openOrder(page, EMPTY)
    for (const field of ['callbackPhone', 'approvalLimitCents', 'odometer', 'fuelLevel'] as const) {
      await expect(value(page, field)).toHaveText(header.notSet)
      await expect(page.getByTestId(`order-intake-edit-${field}`)).toHaveAccessibleName(new RegExp(`: ${copy.add}$`))
    }
    await page.getByRole('button', { name: copy.history.title }).click()
    await expect(page.getByText(copy.history.empty)).toBeVisible()
    await page.getByTestId('order-intake-history').scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'aut3909-intake-values-empty-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN number and limit are changed and the page reloaded THEN the new values and the history with person, old and new are shown', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const patches = await openOrder(page, { ...EMPTY, callback_phone: '+43 660 1111111', approval_limit_cents: 20000 })
    await enter(page, 'callbackPhone', '+43 660 2222222')
    await expect(value(page, 'callbackPhone')).toHaveText('+43 660 2222222')
    await enter(page, 'approvalLimitCents', '350')
    await expect(value(page, 'approvalLimitCents')).toContainText('350,00')
    await page.reload()
    await openMoreDetails(page)
    await expect(value(page, 'callbackPhone')).toHaveText('+43 660 2222222')
    await expect(value(page, 'approvalLimitCents')).toContainText('350,00')
    await value(page, 'callbackPhone').scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'aut3909-intake-values-changed-de-375')

    await page.getByRole('button', { name: copy.history.title }).click()
    const history = page.getByTestId('order-intake-history')
    await expect(history).toContainText('Berta Beispiel')
    await expect(history).toContainText('+43 660 1111111 → +43 660 2222222')
    await expect(history).toContainText('200,00')
    // A taller phone viewport, so the sticky footer covers neither of the two entries.
    await page.setViewportSize({ width: 375, height: 1400 })
    await history.scrollIntoViewIfNeeded()
    await expect(history.getByRole('listitem')).toHaveCount(2)
    await shot(page, testInfo, 'aut3909-intake-values-history-de-375')
    expect(patches).toEqual([{ callbackPhone: '+43 660 2222222' }, { approvalLimitCents: 35000 }])
    expect(errors).toEqual([])
  })

  test('WHEN the odometer is below the last reading THEN it is saved only after a confirmation', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const patches = await openOrder(page, { ...EMPTY, odometer: 512000, fuel_level: 40 })
    await enter(page, 'odometer', '51200')
    const editor = page.getByTestId('order-intake-editor')
    await expect(editor.getByRole('alert')).toContainText('512.000')
    expect(patches).toEqual([])
    await shot(page, testInfo, 'aut3909-odometer-lower-confirm-de-375')
    await editor.getByRole('button', { name: copy.saveAnyway }).click()
    await expect(value(page, 'odometer')).toContainText('51.200')
    await enter(page, 'fuelLevel', '75')
    await expect(value(page, 'fuelLevel')).toHaveText('75%')
    await value(page, 'fuelLevel').scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'aut3909-odometer-fuel-saved-de-375')
    expect(patches).toEqual([{ odometer: 51200, confirmLowerOdometer: true }, { fuelLevel: 75 }])
    expect(errors).toEqual([])
  })

  test('WHEN the order was invoiced meanwhile THEN saving shows why it failed', async ({ page }, testInfo) => {
    await openOrder(page, EMPTY, 409)
    await enter(page, 'callbackPhone', '+43 660 3333333')
    await expect(page.getByText('Der Auftrag ist bereits abgerechnet.')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await shot(page, testInfo, 'aut3909-intake-values-save-refused-de-375')
  })

  test('WHEN the order is invoiced THEN the values are shown without an editor', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await openOrder(page, { status: 'INVOICED', callback_phone: '+43 660 1111111', approval_limit_cents: null, odometer: 51200, fuel_level: 40 })
    await expect(value(page, 'odometer')).toContainText('51.200')
    await expect(page.locator('[data-testid^="order-intake-edit-"]')).toHaveCount(0)
    await value(page, 'callbackPhone').scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'aut3909-intake-values-invoiced-de-375')
    expect(errors).toEqual([])
  })

  test('AUT-3928: WHEN a new customer is registered with a phone THEN the order shows it as a callable callback number', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const oi = deWorkshop.orderIntake
    let sentPhone: string | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), (route) =>
      route.fulfill({ status: 201, json: { id: 'veh-1', customer: { id: 'cus-1' } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      sentPhone = (route.request().postDataJSON() as { callbackPhone?: string }).callbackPhone ?? null
      return route.fulfill({ status: 201, json: { id: ORDER_ID } })
    })
    await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, shopFormValues(oi, false))
    await expect(dialog.getByLabel(deWorkshop.startService.callbackPhone)).toHaveValue('0699 1111111')
    await dialog.getByRole('button', { name: oi.checkInLater }).click()
    await expect.poll(() => sentPhone).toBe('0699 1111111')

    await openOrder(page, { ...EMPTY, callback_phone: sentPhone, odometer: 12000, fuel_level: 50 })
    const phone = value(page, 'callbackPhone').getByRole('link')
    await expect(phone).toHaveText('0699 1111111')
    await expect(phone).toHaveAttribute('href', 'tel:06991111111')
    await phone.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'aut3928-new-customer-callback-on-order-de-375')
    expect(errors).toEqual([])
  })
})
