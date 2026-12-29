import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockJson, mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll, pageOverflow } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { addOrderNote } from './utils/workshop-order-page'

/** AUT-4018: two advisors on one order. The mock holds the stored order and refuses saves like the API does. */
const ORDER_ID = 'wo-4018'
const PATCH_URL = `/api/workshop/orders/${ORDER_ID}`
const OLD_TEXT = 'Bremsen quietschen.'
const THEIR_TEXT = 'Bremsen quietschen. BREMSEN OHNE WIRKUNG, nicht fahren!'
const MY_TEXT = 'Bremsen quietschen.\nAuspuff laut'

type Stored = Record<'reportedIssue' | 'notes', string> & { priority: string | null; pickup_promised_at: string | null }

const EXPECTED_FIELDS = [
  ['expectedReportedIssue', 'reportedIssue'],
  ['expectedNotes', 'notes'],
  ['expectedPriority', 'priority'],
  ['expectedPickupPromisedAt', 'pickup_promised_at'],
] as const

async function openOrder(page: Page, language: 'de' | 'en' = 'de') {
  const stored: Stored = { reportedIssue: OLD_TEXT, notes: '', priority: null, pickup_promised_at: null }
  const patches: Record<string, unknown>[] = []
  const order = () => ({
    ...createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4018', status: 'INTAKE' }),
    ...stored,
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), language)
  await ensureDefaultScopeContextHandshake(page)
  await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-4018')
  for (const path of [
    '/api/workshop-orders/inspection-device-sources',
    `/api/workshop-orders/${ORDER_ID}/measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    '/api/settings/catalog-providers',
    '/api/vehicles/veh-123/notices',
    '/api/vehicles/veh-123/inspection-records',
    `${PATCH_URL}/mechanic-findings`,
    '/api/finance/settings',
  ]) {
    await mockJson(page, path, { data: [] })
  }
  await mockJson(page, '/api/vehicles/veh-123', createMockWorkshopOrder().vehicle)
  await mockJson(page, `${PATCH_URL}/check-in`, null)
  await page.route(AutoCorePage.apiRouteMatcher(PATCH_URL), (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ status: 200, json: order() })
    const body = route.request().postDataJSON() as Record<string, unknown>
    patches.push(body)
    const stale = EXPECTED_FIELDS.some(([expected, field]) => expected in body && (body[expected] ?? '') !== (stored[field] ?? ''))
    if (stale) return route.fulfill({ status: 409, json: { code: 'WORKSHOP_ORDER_FIELD_STALE', message: 'changed' } })
    for (const field of ['reportedIssue', 'notes', 'priority'] as const) {
      if (field in body) Object.assign(stored, { [field]: body[field] })
    }
    if ('pickupPromisedAt' in body) stored.pickup_promised_at = body.pickupPromisedAt as string | null
    return route.fulfill({ status: 200, json: order() })
  })
  await page.goto(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: /WO-2026-4018/ }).first()).toBeVisible()
  return { stored, patches }
}

/** Opens the editor on the old text, lets the colleague save, then saves the own text. */
async function editWhileColleagueSaves(page: Page, ariaLabel: string, colleagueSaves: () => void, mine: string) {
  await page.getByRole('button').filter({ hasText: OLD_TEXT }).click()
  const editor = page.getByLabel(ariaLabel)
  await expect(editor).toHaveValue(OLD_TEXT)
  colleagueSaves()
  await editor.fill(mine)
  await editor.blur()
}

for (const { language, locale, width, height } of [
  { language: 'de', locale: deWorkshop, width: 1280, height: 800 },
  { language: 'de', locale: deWorkshop, width: 375, height: 812 },
  { language: 'en', locale: enWorkshop, width: 375, height: 812 },
] as const) {
  test(`${language} ${width}px: WHEN a colleague changed the reported issue THEN both versions show and one click keeps both`, async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 409, urlSuffix: PATCH_URL })
    await page.setViewportSize({ width, height })
    const { stored } = await openOrder(page, language)
    await editWhileColleagueSaves(page, locale.taskList.reportedIssueAria, () => (stored.reportedIssue = THEIR_TEXT), MY_TEXT)

    const dialog = page.getByTestId('order-field-conflict')
    await expect(dialog.getByTestId('conflict-theirs')).toContainText(THEIR_TEXT)
    await expect(dialog.getByTestId('conflict-mine')).toContainText('Auspuff laut')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    for (const name of [locale.orderDetail.conflict.keepTheirs, locale.orderDetail.conflict.saveMine, locale.orderDetail.conflict.saveBoth]) {
      const button = dialog.getByRole('button', { name })
      await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await expectNoPageScroll(page)
    await testInfo.attach(`workshop-order-conflict-reported-issue-${language}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: locale.orderDetail.conflict.saveBoth }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => stored.reportedIssue).toBe(`${THEIR_TEXT}\nAuspuff laut`)
    await expect(page.getByRole('button').filter({ hasText: 'Auspuff laut' })).toContainText(THEIR_TEXT)
    await testInfo.attach(`workshop-order-conflict-both-kept-${language}-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
}

test('WHEN the own note is discarded THEN the colleague note stays and nothing more is saved', async ({ page }, testInfo) => {
  const errors = trackErrors(page, { status: 409, urlSuffix: PATCH_URL })
  const { stored, patches } = await openOrder(page)
  await addOrderNote(page, deWorkshop.taskList.internalNotes)
  const editor = page.getByLabel(deWorkshop.taskList.internalNotesAria)
  stored.notes = 'Kunde wartet'
  await editor.fill('Teile bestellt')
  await editor.blur()

  const dialog = page.getByTestId('order-field-conflict')
  await expect(dialog.getByTestId('conflict-mine')).toContainText('Teile bestellt')
  await dialog.getByRole('button', { name: deWorkshop.orderDetail.conflict.keepTheirs }).click()

  await expect(page.getByRole('button').filter({ hasText: 'Kunde wartet' })).toBeVisible()
  expect(patches).toHaveLength(1)
  await testInfo.attach('workshop-order-conflict-notes-discarded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN a colleague changed another field THEN the save passes without a dialog', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const { stored } = await openOrder(page)
  await editWhileColleagueSaves(page, deWorkshop.taskList.reportedIssueAria, () => (stored.notes = 'Kunde wartet'), MY_TEXT)

  await expect(page.getByText(deWorkshop.orderDetail.toast.reportedIssueSaved)).toBeVisible()
  await expect(page.getByTestId('order-field-conflict')).toHaveCount(0)
  expect(stored).toMatchObject({ reportedIssue: MY_TEXT, notes: 'Kunde wartet' })
  await testInfo.attach('workshop-order-conflict-other-field-saved-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN a colleague raised the priority THEN the own choice is offered next to theirs', async ({ page }, testInfo) => {
  const errors = trackErrors(page, { status: 409, urlSuffix: PATCH_URL })
  const { stored } = await openOrder(page)
  stored.priority = 'URGENT'
  await page.getByRole('combobox', { name: deWorkshop.taskList.priorityAria }).click()
  await page.getByRole('option', { name: deWorkshop.taskList.priority.HIGH }).click()

  const dialog = page.getByTestId('order-field-conflict')
  await expect(dialog.getByTestId('conflict-theirs')).toContainText(deWorkshop.taskList.priority.URGENT)
  await expect(dialog.getByTestId('conflict-mine')).toContainText(deWorkshop.taskList.priority.HIGH)
  await testInfo.attach('workshop-order-conflict-priority-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: deWorkshop.orderDetail.conflict.saveMine }).click()
  await expect.poll(() => stored.priority).toBe('HIGH')
  expect(errors).toEqual([])
})

test('WHEN a colleague changed the pickup time THEN the own input stays next to the new time', async ({ page }, testInfo) => {
  const errors = trackErrors(page, { status: 409, urlSuffix: PATCH_URL })
  await page.setViewportSize({ width: 375, height: 812 })
  const { stored } = await openOrder(page)
  await page.getByTestId('order-pickup-trigger').click()
  stored.pickup_promised_at = '2031-03-04T15:00:00.000Z'
  const input = page.getByLabel(deWorkshop.orderHeader.pickup.label, { exact: true })
  await input.fill('2031-03-05T09:30')
  await page.getByRole('button', { name: deWorkshop.orderHeader.pickup.save, exact: true }).click()

  await expect(page.getByTestId('order-pickup-conflict')).toContainText('04.03.2031')
  await expect(input).toHaveValue('2031-03-05T09:30')
  await testInfo.attach('workshop-order-conflict-pickup-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(stored.pickup_promised_at).toBe('2031-03-04T15:00:00.000Z')
  expect(errors).toEqual([])
})

test('WHEN the page is left before the refusal arrives THEN a toast leads back to the own text', async ({ page }, testInfo) => {
  const { stored } = await openOrder(page)
  // The order list the test leaves to.
  await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(AutoCorePage.apiRouteMatcher(PATCH_URL), async (route) => {
    if (route.request().method() === 'PATCH') await held
    await route.fallback()
  })
  const sent = page.waitForRequest((request) => request.method() === 'PATCH')
  await editWhileColleagueSaves(page, deWorkshop.taskList.reportedIssueAria, () => (stored.reportedIssue = THEIR_TEXT), MY_TEXT)
  await sent
  // A client-side navigation: a reload would drop the pending save.
  await page.evaluate(() => {
    window.history.pushState({}, '', '/workshop/orders')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page.getByRole('heading', { name: /WO-2026-4018/ })).toHaveCount(0)
  release()

  const message = deWorkshop.orderDetail.conflict.unsaved
    .replace('{{record}}', 'WO-2026-4018')
    .replace('{{field}}', deWorkshop.orderDetail.fieldLabels.reportedIssue)
  await expect(page.getByText(message)).toBeVisible()
  await testInfo.attach('workshop-order-conflict-left-page-toast-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: deWorkshop.orderDetail.conflict.open, exact: true }).click()
  await expect(page.getByTestId('order-field-conflict').getByTestId('conflict-mine')).toContainText('Auspuff laut')
  await testInfo.attach('workshop-order-conflict-left-page-return-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

/** AUT-4035: the text must not get lost on browser back, and a failed save keeps it on screen. */
for (const { field, fieldLabel } of [
  { field: 'reportedIssue', fieldLabel: deWorkshop.orderDetail.fieldLabels.reportedIssue },
  { field: 'notes', fieldLabel: deWorkshop.orderDetail.fieldLabels.notes },
] as const) {
  test(`WHEN the browser goes back while ${field} is typed and the save fails THEN the own text waits with "Erneut speichern"`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const { stored, patches } = await openOrder(page)
    // The order list the test goes back to.
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    let offline = true
    await page.route(AutoCorePage.apiRouteMatcher(PATCH_URL), (route) =>
      offline && route.request().method() === 'PATCH' ? route.abort() : route.fallback(),
    )
    // An earlier history entry of the same app, so that "back" stays in this document.
    await page.evaluate((orderPath) => {
      window.history.replaceState({ idx: 0 }, '', '/workshop/orders')
      window.history.pushState({ idx: 1 }, '', orderPath)
    }, `/workshop/orders/${ORDER_ID}`)

    let editor
    if (field === 'notes') {
      await addOrderNote(page, deWorkshop.taskList.internalNotes)
      editor = page.getByLabel(deWorkshop.taskList.internalNotesAria)
    } else {
      await page.getByRole('button').filter({ hasText: OLD_TEXT }).click()
      editor = page.getByLabel(deWorkshop.taskList.reportedIssueAria)
    }
    await editor.fill(MY_TEXT)
    const refused = page.waitForEvent('requestfailed', (request) => request.method() === 'PATCH')
    await page.evaluate(() => window.history.back())
    await refused
    await expect(page.getByRole('heading', { name: /WO-2026-4018/ })).toHaveCount(0)

    await page.evaluate(() => window.history.forward())
    const marker = page.getByRole('alert').filter({ hasText: `${fieldLabel} nicht gespeichert` })
    await expect(marker.getByTestId('unsaved-text')).toHaveText(MY_TEXT)
    await marker.scrollIntoViewIfNeeded()
    // Only the marker is measured: the failure toast has its own place over the page.
    await expect.poll(async () => { const box = await marker.boundingBox(); return box ? box.x + box.width : Infinity }).toBeLessThanOrEqual(375)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach(`workshop-order-save-failed-own-text-${field}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })

    offline = false
    await marker.getByRole('button', { name: deWorkshop.orderDetail.saveAgain }).click()
    await expect.poll(() => stored[field]).toBe(MY_TEXT)
    await expect(marker).toHaveCount(0)
    expect(patches).toHaveLength(1)
    // Expected: the one refused PATCH, and the order list requests that "forward" cancels while they are still under way.
    const patch = `requestfailed: ${new URL(PATCH_URL, page.url()).href}`
    const list = /^requestfailed: .*\/api\/workshop\/orders(\/capped-count)?\?/
    expect(errors.filter((error) => error !== patch && !list.test(error) && !error.includes('net::ERR_FAILED'))).toEqual([])
  })
}
