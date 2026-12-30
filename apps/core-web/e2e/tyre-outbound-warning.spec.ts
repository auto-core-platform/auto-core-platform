import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockListResponse } from './utils/mock-factories'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }

const warning = deInventory.tyreStorage.actionDialog.outboundWarning
const replacement = deInventory.tyreStorage.replacement
const WINTER_ID = '23130000-0000-4000-8000-000000000002'
const SUMMER_ID = '23130000-0000-4000-8000-000000000001'

function evaluation(minimumTreadMm: number, reasonCodes: string[], ageMonths: number) {
  return { status: reasonCodes.length ? 'URGENT' : 'GOOD', reasonCodes, minimumTreadMm, dot: { ageMonths, minimumAgeMonths: ageMonths, productionWeek: 15, productionYear: 2017 } }
}
function tyreSet(id: string, number: string, season: string, tread: number, codes: string[], age: number) {
  return {
    id, number, customerId: 'cust-1', vehicleId: 'veh-1', siteId: 'e2e-site-1', locationId: 'rack-1', locationCode: 'RL-A',
    label: `Satz ${number}`, season, tyreCount: 4, rimType: 'ALLOY', brand: null, model: null, dimension: '205/55 R16',
    dotCodes: ['1517'], treadDepthMm: { FL: tread, FR: tread, RL: tread, RR: tread }, conditionNotes: null, status: 'IN_STORAGE',
    storedSince: '2026-11-01', binLabel: 'A1', customerName: 'Demo Kunde', customerPhone: '+43 660 1234567', vehiclePlate: 'W-TEST-1', events: [], latestMeasurement: null,
    recordedEvaluation: Object.fromEntries(['FL', 'FR', 'RL', 'RR'].map((p) => [p, evaluation(tread, codes, age)])),
  }
}
const SETS: Record<string, ReturnType<typeof tyreSet>> = {
  [WINTER_ID]: tyreSet(WINTER_ID, 'TS-000002', 'WINTER', 3.6, ['AT_WINTER_TREAD_INSUFFICIENT', 'DOT_REPLACEMENT_RECOMMENDED'], 115),
  [SUMMER_ID]: tyreSet(SUMMER_ID, 'TS-000001', 'SUMMER', 5.5, [], 20),
}

async function mockSet(page: Page, id: string, { otherSetAssigned = false } = {}) {
  const writes: unknown[] = []
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'ADMIN')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === `/api/tyre-sets/${id}/check-out` && method === 'POST') {
      const body = route.request().postDataJSON() as { confirmOtherSet?: boolean }
      writes.push(body)
      if (otherSetAssigned && !body.confirmOtherSet) return json({ statusCode: 409, code: 'TYRE_OUTBOUND_OTHER_SET_ASSIGNED' }, 409)
      return json({ ...SETS[id], status: 'CHECKED_OUT' })
    }
    if (path === `/api/tyre-sets/${id}`) return json(SETS[id])
    if (path === '/api/customers/cust-1') return json({ id: 'cust-1', type: 'PRIVATE', first_name: 'Demo', last_name: 'Kunde', phone: '+43 660 1234567' })
    if (path === '/api/me/sites') return json([{ id: 'e2e-site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }])
    if (path === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    if (method !== 'GET') return json({ message: 'Unexpected synthetic write' }, 400)
    return json(createMockListResponse([]))
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return writes
}

async function openCheckOut(page: Page, id: string) {
  const ready = waitForDeNamespace(page, 'inventory', 1000)
  await new AutoCorePage(page, SETS[id].number).navigate(`/workshop/tyre-storage/${id}`)
  await ready
  await page.getByRole('button', { name: deInventory.tyreStorage.actionDialog.checkOut }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
}

test.describe('AUT-2313 Warnung beim Auslagern', () => {
  for (const width of [1280, 375]) {
    test(`WHEN a winter set with 3.6 mm and DOT 115 months is released THEN the warning shows the values and confirming is noted (de, ${width})`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      const writes = await mockSet(page, WINTER_ID)
      await page.setViewportSize({ width, height: 900 })
      await openCheckOut(page, WINTER_ID)
      const notice = page.getByRole('dialog').getByTestId('tyre-outbound-warning')
      await expect(notice).toContainText(warning.title)
      await expect(notice.getByRole('link', { name: '+43 660 1234567' })).toBeVisible()
      await expect(notice.getByRole('link', { name: replacement.quote })).toBeVisible()
      await expect(notice).toContainText('3,6 mm')
      await expect(notice).toContainText('115')
      await testInfo.attach(`aut-2313-outbound-warning-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('button', { name: deCommon.actions.confirm }).click()
      await expect.poll(() => writes.length).toBe(1)
      expect(JSON.stringify(writes[0])).toContain('Trotz Warnung ausgegeben')
      expect(flowErrors).toEqual([])
    })
  }

  test('WHEN a healthy set with 5.5 mm is released THEN no warning is shown and the note stays empty (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    const writes = await mockSet(page, SUMMER_ID)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openCheckOut(page, SUMMER_ID)
    await expect(page.getByTestId('tyre-outbound-warning')).toHaveCount(0)
    await testInfo.attach('aut-2313-outbound-no-warning-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: deCommon.actions.confirm }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(JSON.stringify(writes[0])).not.toContain('Warnung')
    expect(flowErrors).toEqual([])
  })
})

test.describe('AUT-4196 Angebot für neue Reifen', () => {
  test('WHEN a worn set is opened THEN the set page leads to a quote prefilled with season and size (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await mockSet(page, WINTER_ID)
    await page.setViewportSize({ width: 375, height: 800 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, SETS[WINTER_ID].number).navigate(`/workshop/tyre-storage/${WINTER_ID}`)
    await ready
    const hint = page.getByTestId('tyre-outbound-warning')
    await expect(hint).toContainText(replacement.title)
    await expect(hint.getByRole('button', { name: replacement.markInformed })).toBeVisible()
    await hint.getByRole('link', { name: replacement.quote }).click()
    await expect(page).toHaveURL(/\/sales-orders\/new\?quote=1&customerId=cust-1/)
    await expect(page.getByLabel(deSales.orders.create.internalNotes)).toHaveValue('Neue Reifen: Winter, 205/55 R16')
    await testInfo.attach('aut-4196-tyre-quote-prefilled-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })
})

test.describe('AUT-4162 Anderen als den zugeordneten Satz ausgeben', () => {
  const otherSet = deInventory.tyreStorage.otherSet

  for (const width of [1280, 375]) {
    test(`WHEN another set is assigned THEN check-out asks, cancel books nothing and yes confirms (de, ${width})`, async ({ page }, testInfo) => {
      const writes = await mockSet(page, SUMMER_ID, { otherSetAssigned: true })
      await page.setViewportSize({ width, height: 900 })
      await openCheckOut(page, SUMMER_ID)
      const confirm = page.getByRole('button', { name: deCommon.actions.confirm })
      const question = page.getByRole('alertdialog', { name: otherSet.title })
      await confirm.click()
      await expect(question).toContainText(otherSet.body)
      await testInfo.attach(`aut-4162-checkout-other-set-question-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await question.getByRole('button', { name: deCommon.actions.cancel }).click()
      await expect(question).toHaveCount(0)
      await expect(confirm).toBeEnabled()
      expect(writes).toHaveLength(1)
      await testInfo.attach(`aut-4162-checkout-other-set-cancelled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await confirm.click()
      await question.getByRole('button', { name: otherSet.confirm }).click()
      await expect(page.getByText(deInventory.tyreStorage.actionDialog.success)).toBeVisible()
      expect(writes.at(-1)).toMatchObject({ confirmOtherSet: true })
      await testInfo.attach(`aut-4162-checkout-other-set-booked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
