import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockCheckInPage } from './utils/check-in-mocks'
import { openDocumentsMenu } from './utils/workshop-order-page'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const ORDER_ID = 'ws-check-in-all-ok-1'
const CHECK_IN_ID = '51500000-0000-4000-8000-000000002481'

type Item = { id: string; label_snapshot: string; passed: boolean | null; notes: string | null; is_required: boolean }
type Patch = { items: Array<{ id: string; passed?: boolean }> }

const CASES = [
  { name: 'all-unset', initial: Array<boolean | null>(8).fill(null), expected: Array<boolean>(8).fill(true) },
  {
    name: 'keeps-mangel',
    initial: [false, ...Array<boolean | null>(7).fill(null)],
    expected: [false, ...Array<boolean>(7).fill(true)],
  },
]

async function mockCheckIn(page: Page, items: Item[]) {
  let revision = 1
  const patches: Patch[] = []
  const completeRequests: string[] = []
  const checkIn = () => ({
    id: CHECK_IN_ID,
    workshop_order_id: ORDER_ID,
    status: 'DRAFT',
    revision,
    condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers_json: [],
    items_left: '',
    key_count: 0,
    warning_lights: [],
    odometer: 88000,
    fuel_level: 60,
    inspection_id: 'insp-1',
    content_sha256: null,
    completed_at: null,
    pdf_sha256: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-2481', status: 'INTAKE' })
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}${path}`)

  await page.route(route(''), (r) => r.fulfill(json(order)))
  await page.route(route('/check-in'), (r) => r.fulfill(json(checkIn())))
  await page.route(route('/check-in/media'), (r) => r.fulfill(json({ data: [] })))
  await page.route(route('/check-in/complete'), (r) => {
    completeRequests.push(r.request().method())
    return r.abort()
  })
  await page.route(route('/check-in/inspection'), async (r) => {
    if (r.request().method() === 'PATCH') {
      const body = r.request().postDataJSON() as Patch
      patches.push(body)
      for (const patch of body.items) {
        const item = items.find((candidate) => candidate.id === patch.id)
        if (item && patch.passed !== undefined) item.passed = patch.passed
      }
      revision += 1
    }
    await r.fulfill(json({ title: 'Annahme-Check', items }))
  })
  return { patches, completeRequests }
}

const makeItems = (initial: Array<boolean | null>): Item[] =>
  initial.map((passed, index) => ({ id: `item-${index + 1}`, label_snapshot: `Punkt ${index + 1}`, passed, notes: null, is_required: true }))

for (const width of [375, 1280]) {
  test.describe(`AUT-2481: Alle OK at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const scenario of CASES) {
      test(`Alle OK (${scenario.name}) sets unset items to OK and leaves the check-in open`, async ({ page }, testInfo) => {
        const items = makeItems(scenario.initial)
        const { patches, completeRequests } = await mockCheckIn(page, items)
        await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

        const allOk = page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true })
        await expect(allOk).toBeVisible()
        expect((await allOk.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        await allOk.click()

        await expect(allOk).toHaveCount(0)
        expect(items.map((item) => item.passed)).toEqual(scenario.expected)
        expect(patches).toHaveLength(1)
        expect(patches[0].items.every((item) => item.passed === true)).toBe(true)
        expect(completeRequests).toEqual([])
        await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}/check-in$`))
        await testInfo.attach(`check-in-all-ok-${scenario.name}-de-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    }

    test('Weiter stays disabled with a visible reason until every required check is set, step 3 recaps only Mängel', async ({ page }, testInfo) => {
      const items = makeItems([false, ...Array<boolean | null>(7).fill(null)])
      await mockCheckIn(page, items)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

      const next = page.getByTestId('check-in-next')
      await expect(next).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByTestId('check-in-footer-reason')).toBeVisible()
      await expect(page.getByTestId('check-in-item-required-error')).toHaveCount(0)
      await testInfo.attach(`check-in-next-blocked-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      // Leaving an open item marks only that item.
      const pass = (n: number) =>
        page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAria.replace('{{label}}', `Punkt ${n}`) })
      await pass(2).focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(pass(3)).toBeFocused()
      await expect(page.getByTestId('check-in-item-required-error')).toHaveCount(1)
      await expect(page.getByRole('listitem').filter({ hasText: 'Punkt 2' }).getByTestId('check-in-item-required-error')).toBeVisible()
      await testInfo.attach(`check-in-item-left-error-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      // Attempting Weiter marks every open item (7), not the decided one, and stays on step 1.
      // aria-disabled buttons fail Playwright's enabled check, but users can still press them.
      await next.click({ force: true })
      await expect(page.getByTestId('check-in-item-required-error')).toHaveCount(7)
      await expect(page.getByRole('listitem').filter({ hasText: 'Punkt 1' }).getByTestId('check-in-item-required-error')).toHaveCount(0)
      await expect(page.getByTestId('check-in-footer-reason')).toBeVisible()
      await expect(page.getByTestId('check-in-step-vehicle')).toBeVisible()
      await testInfo.attach(`check-in-next-attempted-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true }).click()
      await expect(next).not.toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByTestId('check-in-footer-reason')).toHaveCount(0)
      await expect(page.getByTestId('check-in-item-required-error')).toHaveCount(0)

      await next.click()
      await expect(page.getByTestId('check-in-step-condition')).toBeVisible()
      await next.click()
      await expect(page.getByTestId('check-in-step-review')).toBeVisible()
      // Anti-criterion: step 3 never repeats the editable rows, only deviations.
      await expect(page.getByTestId('check-in-checklist-summary-defects')).toContainText('Punkt 1')
      await expect(page.getByTestId('check-in-checklist-summary')).not.toContainText('Punkt 2')
      await expect(page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true })).toHaveCount(0)
      await testInfo.attach(`check-in-review-summary-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('opening step 1 shows no item errors, keeps the reason line and focuses the first item', async ({ page }, testInfo) => {
      await mockCheckIn(page, makeItems(Array<boolean | null>(8).fill(null)))
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

      await expect(page.getByTestId('check-in-next')).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByTestId('check-in-footer-reason')).toBeVisible()
      await expect(page.getByTestId('check-in-item-required-error')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAria.replace('{{label}}', 'Punkt 1') }),
      ).toBeFocused()
      await testInfo.attach(`check-in-step1-open-no-errors-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('working elsewhere on step 1 does not mark untouched items', async ({ page }, testInfo) => {
      await mockCheckIn(page, makeItems(Array<boolean | null>(8).fill(null)))
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

      const errors = page.getByTestId('check-in-item-required-error')
      await page.locator('#check-in-odometer').click()
      await expect(page.locator('#check-in-odometer')).toBeFocused()
      await expect(errors).toHaveCount(0)
      await page.locator('#check-in-key-count').click()
      await expect(errors).toHaveCount(0)
      await page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true }).click()
      await expect(errors).toHaveCount(0)
      await testInfo.attach(`check-in-elsewhere-no-errors-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('single item can be switched to Mangel after Alle OK', async ({ page }, testInfo) => {
      const items = makeItems(Array<boolean | null>(8).fill(null))
      const { patches } = await mockCheckIn(page, items)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)

      await page.getByRole('button', { name: deWorkshop.checkIn.inspection.passAll, exact: true }).click()
      await expect.poll(() => items.every((item) => item.passed === true)).toBe(true)

      const failButton = page.getByRole('button', {
        name: deWorkshop.checkIn.inspection.failAria.replace('{{label}}', 'Punkt 3'),
      })
      await failButton.click()
      await expect.poll(() => items[2].passed).toBe(false)

      expect(patches).toHaveLength(2)
      expect(patches[1].items).toEqual([{ id: 'item-3', passed: false }])
      expect(items.filter((item) => item.passed === true)).toHaveLength(7)
      await failButton.scrollIntoViewIfNeeded()
      await testInfo.attach(`check-in-all-ok-then-mangel-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('AUT-3913: customer not present', () => {
  test.use({ viewport: { width: 375, height: 900 } })

  test('WHEN the advisor completes with "Schlüsseleinwurf" THEN the order no longer says "Check-in offen"', async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text())
    })
    page.on('pageerror', (error) => problems.push(error.message))
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-3913', status: 'INTAKE' })
    // The check-in-only mocks answer the order page too; the record below changes on completion.
    await mockCheckInPage(page, order, order.vehicle)
    let record: Record<string, unknown> = {
      id: CHECK_IN_ID, workshop_order_id: ORDER_ID, status: 'DRAFT', revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [], items_left: '', key_count: 1, warning_lights: [], odometer: 88000, fuel_level: 60,
    }
    const requests: unknown[] = []
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    const route = (path: string) => AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in${path}`)
    await page.route(route(''), (r) => r.fulfill(json(record)))
    await page.route(/\/api\/workshop-check-ins\/[^/]+\/tyre-measurements/, (r) => r.fulfill(json({ data: [] })))
    await page.route(route('/complete-without-customer'), (r) => {
      requests.push(r.request().postDataJSON())
      record = {
        ...record, status: 'COMPLETED', revision: 2, completed_at: new Date().toISOString(),
        customer_absent_reason: 'KEY_DROP', recorded_by_name: 'Sam Berater',
      }
      return r.fulfill(json(record))
    })

    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}/check-in`)
    await page.getByRole('button', { name: deWorkshop.checkIn.steps.review.nav }).click()
    await page.getByRole('checkbox', { name: deWorkshop.checkIn.absent.toggle }).click()
    const reason = page.getByText(deWorkshop.checkIn.absent.reasons.KEY_DROP, { exact: true })
    await expect.poll(async () => Math.round((await page.locator('label').filter({ has: page.getByRole('radio') }).first().boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await reason.click()
    await page.getByRole('button', { name: deWorkshop.checkIn.complete.action }).click()

    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    // Done: the page asks for the Annahme neither as main action nor as a notice, and offers its protocol.
    const documents = await openDocumentsMenu(page)
    const { title, print } = deWorkshop.checkIn.protocol
    await expect(documents.getByRole('menuitem', { name: `${title}: ${print}` })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(documents).toBeHidden()
    await expect(page.getByTestId('workshop-order-check-in-link')).toHaveCount(0)
    await expect(page.getByTestId('order-check-in-open')).toHaveCount(0)
    expect(requests).toEqual([expect.objectContaining({ reason: 'KEY_DROP' })])
    expect(problems).toEqual([])
    await testInfo.attach('check-in-customer-absent-order-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
