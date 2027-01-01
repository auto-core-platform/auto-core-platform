import { readFile } from 'node:fs/promises'
import { test, expect, type Page, type TestInfo } from './fixtures/test'
import { DE_STATUS } from './helpers/de-enums'
import { DE_COMMON_ACTIONS, DE_INVENTORY } from './helpers/de-inventory'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eCappedCountBody, e2eCursorPageBody } from './utils/cursor-list-mock'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockInventoryCount, createMockInventoryCountLine, createMockInventoryItem } from './utils/mock-factories'
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import type { InventoryCountPostingPreview } from '../src/api/inventory-counts'

// Pages next to the counts that some tests open; a mock in the test wins.
test.beforeEach(async ({ page }) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: { mechanics: [], bays: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: { data: [], meta: { total: 0 } } }))
})

const T = DE_INVENTORY.inventoryCounts
const COUNT_ID = 'count-1'
const BLOCKED_LINES = 'FILTER-01 @ BIN-A1; BRAKE-02 @ BIN-B2'

type MockCount = ReturnType<typeof createMockInventoryCount>

const ENTRIES = [
  { id: 'e1', quantity: '8', countedAt: '2026-12-05T08:15:00.000Z', createdAt: '2026-12-05T08:15:00.000Z', countedByUserId: 'u1', countedByUserName: 'Ana Admin', installationId: null, assumedZero: false, ledgerSeqAtCount: '5' },
  { id: 'e2', quantity: '9', countedAt: '2026-12-05T09:40:00.000Z', createdAt: '2026-12-05T09:40:00.000Z', countedByUserId: 'u2', countedByUserName: 'Ben Berger', installationId: 'scanner-1', assumedZero: false, ledgerSeqAtCount: '6' },
]

function linesFor(status: MockCount['status'], blind = false) {
  return [
    createMockInventoryCountLine({ expectedQtySnapshot: blind ? null : '10' }),
    createMockInventoryCountLine({ id: 'count-line-2', sku: 'BRAKE-02', itemName: 'Brake Pad', locationCode: 'BIN-B2', expectedQtySnapshot: blind ? null : '4', unitCost: null }),
  ]
    .map((line) => (status === 'COMPLETED' || status === 'POSTED' ? line : { ...line, unitCost: null, unitCostSource: null }))
    .map((line, index) => (status === 'DRAFT' ? line : { ...line, countedQty: index === 0 ? '9' : null, entries: index === 0 ? ENTRIES : [] }))
}

function countIn(status: MockCount['status'], overrides: Partial<MockCount> = {}): MockCount {
  const open = status !== 'DRAFT'
  return createMockInventoryCount({
    id: COUNT_ID,
    status,
    scope: 'WAREHOUSE',
    lines: open ? linesFor(status, overrides.blindCount) : [],
    lineCount: open ? 2 : 0,
    countedLineCount: open ? 1 : 0,
    finishedCounterIds: ['u1'],
    ...overrides,
  })
}

/** The server's protocol (AUT-3164) of the stored mock count: values fixed, sums over every line. */
function protocolOf(count: MockCount) {
  const lines = count.lines.map((line) => {
    const counted = line.countedQty == null ? null : Number(line.countedQty)
    const difference = counted == null ? null : counted - Number(line.expectedQtySnapshot ?? 0)
    const unit = line.unitCost == null ? null : Number(line.unitCost)
    const assumedZero = line.entries.at(-1)?.assumedZero ?? false
    return {
      lineId: line.id, locationCode: line.locationCode, sku: line.sku, itemName: line.itemName, unit: 'pcs',
      expectedQty: line.expectedQtySnapshot ?? null, countedQty: line.countedQty ?? null,
      difference: difference == null ? null : String(difference),
      unitValue: line.unitCost ?? null, valueSource: line.unitCostSource ?? null,
      stockValue: counted == null || unit == null ? null : (counted * unit).toFixed(2),
      differenceValue: difference == null || unit == null ? null : (difference * unit).toFixed(2),
      countKind: counted == null ? 'NOT_COUNTED' : assumedZero ? 'ASSUMED_ZERO' : 'COUNTED', recount: 'NONE',
      countedByName: assumedZero ? null : (line.entries.at(-1)?.countedByUserName ?? null), countedAt: line.entries.at(-1)?.countedAt ?? null,
    }
  })
  const sum = (values: (string | null)[]) => values.reduce((total, value) => total + Number(value ?? 0), 0).toFixed(2)
  const differences = lines.map((line) => line.differenceValue)
  return {
    countNumber: count.countNumber, description: count.description ?? null, status: count.status, companyName: 'Musterwerkstatt GmbH',
    siteName: 'Zentrale', scope: count.scope, rootLocationCode: 'WH-1', itemCount: 0, effectiveDate: count.effectiveDate,
    openedAt: '2026-12-05T08:00:00.000Z', openedByName: 'Ana Admin', completedAt: '2026-12-06T08:00:00.000Z', completedByName: 'Ben Berger',
    postedAt: '2026-12-07T10:15:00.000Z', postedByName: 'Cora Chefin', counterNames: ['Ben Berger'], valuation: 'FIXED', valuesVisible: true, lines,
    totals: {
      stockValue: sum(lines.map((line) => line.stockValue)),
      surplusValue: sum(differences.filter((value) => Number(value) > 0)),
      shortageValue: sum(differences.filter((value) => Number(value) < 0)),
      balanceValue: sum(differences),
    },
    unvaluedCount: 0, uncountedCount: lines.filter((line) => line.countKind === 'NOT_COUNTED').length,
    assumedZeroCount: lines.filter((line) => line.countKind === 'ASSUMED_ZERO').length, recountMissingCount: 0, notBookedCount: 0,
  }
}

type Mock = {
  count: MockCount
  calls: string[]
  created: unknown[]
  completeBodies: unknown[]
  blockPost: boolean | string
  forceUncounted: boolean
  preview: { positionCount: number; totalValue: string; effectiveDate: string; countDateBookable?: boolean; countDateLockedUntil?: string | null; movementsSinceEffectiveDate: number; surplusCount?: number; surplusValue?: string; shortageCount?: number; shortageValue?: string; topDeviations?: { lineId: string; difference: string; value: string }[]; alreadyBooked?: { lineId: string; sku: string; locationCode: string; bookedByCountNumber: string }[]; blocked?: InventoryCountPostingPreview['blocked']; blockedValue?: string } | 'fail'
  recounts: string[][]
  postBodies: unknown[]
  cancelBodies: unknown[]
}

async function setRole(page: Page, role: string) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
}

/** Page errors, console errors and failed stocktake API responses of one flow. */
function collectFlowErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    // Failed resource loads are judged by URL below; unstubbed endpoints of the app shell are not part of this flow.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/inventory-counts') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return { errors }
}

/** Opens the cancel dialog from the page button and confirms with a reason. */
async function cancelWithReason(page: Page, reason: string) {
  await page.getByRole('button', { name: T.actions.cancel, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(T.cancelConfirm.reasonLabel).fill(reason)
  await dialog.getByRole('button', { name: T.cancelConfirm.confirm, exact: true }).click()
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** Stateful stub of the stocktake API: every action moves the stored count like the server does. */
async function mockCounts(page: Page, initial: MockCount | null, options: { createdOverrides?: Partial<MockCount>; blockPost?: boolean | string; rejectDate?: { minDate: string; maxDate: string }; fail?: boolean; failRecount?: boolean; failFinish?: boolean; preview?: Mock['preview'] } = {}): Promise<Mock> {
  const mock: Mock = {
    count: initial ?? countIn('DRAFT'),
    calls: [],
    created: [],
    completeBodies: [],
    blockPost: options.blockPost ?? false,
    forceUncounted: false,
    preview: options.preview ?? { positionCount: 2, totalValue: '122', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 },
    recounts: [],
    cancelBodies: [],
    postBodies: [],
  }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill(json([{ id: 'wh-1', code: 'WH-1', name: 'Hauptlager', type: 'warehouse' }])),
  )
  await page.route(/\/api\/inventory-counts(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/inventory-counts', '')
    const key = `${request.method()} ${path || '/'}`
    mock.calls.push(key)
    if (options.fail) return route.fulfill(json({ code: 'INTERNAL_ERROR' }, 500))
    if (key === 'GET /capped-count') return route.fulfill(json(e2eCappedCountBody(initial ? 1 : 0)))
    if (key === 'GET /') return route.fulfill(json(e2eCursorPageBody(initial ? [mock.count] : [])))
    if (key === 'POST /') {
      mock.created.push(request.postDataJSON())
      if (options.rejectDate) return route.fulfill(json({ code: 'INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE', ...options.rejectDate }, 400))
      mock.count = countIn('DRAFT', options.createdOverrides)
      return route.fulfill(json(mock.count, 201))
    }
    if (key === `GET /${COUNT_ID}`) return route.fulfill(json(mock.count))
    if (key === `GET /${COUNT_ID}/protocol`) return route.fulfill(json(protocolOf(mock.count)))
    if (key === `GET /${COUNT_ID}/posting-preview`) {
      return route.fulfill(mock.preview === 'fail' ? json({ code: 'INTERNAL_ERROR' }, 500) : json({ surplusCount: 0, surplusValue: '0', shortageCount: 0, shortageValue: '0', topDeviations: [], alreadyBooked: [], blocked: [], blockedValue: '0', countDateBookable: false, countDateLockedUntil: null, ...mock.preview }))
    }
    if (key === `POST /${COUNT_ID}/open`) mock.count = countIn('OPEN', { lines: linesFor('OPEN').map((l) => ({ ...l, countedQty: null, entries: [] })), countedLineCount: 0 })
    else if (key === `POST /${COUNT_ID}/complete`) {
      const body = request.postDataJSON() as { uncountedAsZero?: boolean } | null
      mock.completeBodies.push(body)
      const uncounted = mock.count.lines.filter((l) => l.countedQty == null).length
      if (mock.forceUncounted || (uncounted > 0 && !body?.uncountedAsZero)) {
        return route.fulfill(json({ code: 'INVENTORY_COUNT_UNCOUNTED_LINES', uncountedCount: String(Math.max(uncounted, 1)) }, 409))
      }
      const lines = mock.count.lines.map((l) => (l.countedQty == null && !l.hasStagedParts ? { ...l, countedQty: '0', entries: [{ ...ENTRIES[0], id: 'e-zero', quantity: '0', assumedZero: true }] } : l))
      mock.count = countIn('COMPLETED', { lines, countedLineCount: lines.filter((l) => l.countedQty != null).length })
    } else if (key === `POST /${COUNT_ID}/recount`) {
      const ids = (request.postDataJSON() as { lineIds: string[] }).lineIds
      mock.recounts.push(ids)
      if (options.failRecount) return route.fulfill(json({ code: 'INTERNAL_ERROR' }, 500))
      mock.count = countIn('COUNTING', { lines: mock.count.lines.map((l) => ({ ...l, recountRequested: ids.includes(l.id) })), finishedCounterIds: [] })
    }
    else if (key === `POST /${COUNT_ID}/finish`) {
      if (options.failFinish) return route.fulfill(json({ code: 'INTERNAL_ERROR' }, 500))
      mock.count = { ...mock.count, finishedCounterIds: [...new Set([...mock.count.finishedCounterIds, 'u2'])] }
    }
    else if (key === `POST /${COUNT_ID}/post`) {
      if (mock.blockPost) {
        const blockedLines = typeof mock.blockPost === 'string' ? mock.blockPost : BLOCKED_LINES
        return route.fulfill(json({ code: 'INVENTORY_COUNT_POSTING_BELOW_RESERVED', sku: 'FILTER-01', locationCode: 'BIN-A1', blockedLines }, 422))
      }
      mock.count = countIn('POSTED', { postedAt: '2026-12-07T10:15:00.000Z', postedByName: 'Cora Chefin' })
      const body = request.postDataJSON() as { recountLineIds?: string[] } | null
      mock.postBodies.push(body)
      if (body?.recountLineIds?.length) return route.fulfill(json({ ...mock.count, recountCount: { id: 'count-2', countNumber: 'IV-2026-0002' } }))
    } else if (key === `POST /${COUNT_ID}/cancel`) {
      const body = request.postDataJSON() as { reason?: string } | null
      mock.cancelBodies.push(body)
      mock.count = countIn('CANCELLED', { cancelReason: body?.reason ?? null })
    }
    else if (key.startsWith(`POST /${COUNT_ID}/lines/`)) {
      const quantity = String((request.postDataJSON() as { quantity: number }).quantity)
      const lines = mock.count.lines.map((l) =>
        l.id === 'count-line-2'
          ? { ...l, countedQty: quantity, implausible: quantity === '25' && l.countedQty !== '25', entries: [...l.entries, { ...ENTRIES[0], id: `e-${l.entries.length + 3}`, quantity }] }
          : l,
      )
      mock.count = countIn('COUNTING', { lines, countedLineCount: lines.filter((l) => l.countedQty != null).length })
    } else return route.fulfill(json({ code: 'NOT_FOUND' }, 404))
    return route.fulfill(json(mock.count))
  })
  return mock
}

const HISTORY = T.detail.history

test.describe('Inventory counts: who did each step (AUT-2122)', () => {
  const POSTED_BY_TWO = {
    openedAt: '2026-12-05T09:00:00.000Z',
    openedByName: 'Ana Admin',
    completedAt: '2026-12-06T09:30:00.000Z',
    completedByName: 'Ben Berger',
    postedAt: '2026-12-07T10:15:00.000Z',
    postedByName: 'Cora Chefin',
  }

  for (const width of [1280, 375]) {
    test(`${width}px: the detail names who created, opened, completed and posted and when`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      await mockCounts(page, countIn('POSTED', POSTED_BY_TWO))
      await page.goto(`/inventory-counts/${COUNT_ID}`)

      const history = page.getByTestId('inventory-count-history')
      await expect(history.getByTestId('inventory-count-history-created')).toContainText('von Ana Admin am 05.12.2026')
      await expect(history.getByTestId('inventory-count-history-opened')).toContainText('von Ana Admin')
      await expect(history.getByTestId('inventory-count-history-completed')).toContainText('von Ben Berger am 06.12.2026')
      await expect(history.getByTestId('inventory-count-history-posted')).toContainText('von Cora Chefin am 07.12.2026')
      await expect(history.getByTestId('inventory-count-history-created').locator('dt')).toHaveText(HISTORY.created)
      await expect(history.getByTestId('inventory-count-history-posted').locator('dt')).toHaveText(HISTORY.posted)
      await expect(history.getByTestId('inventory-count-history-cancelled')).toHaveCount(0)
      if (width < 600) expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await attach(page, testInfo, `inventory-count-history-posted-de-${width}`)
      expect(errors.errors).toEqual([])
    })
  }

  test('a cancelled count names who cancelled it and shows no posting', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('CANCELLED', { cancelledAt: '2026-12-06T09:30:00.000Z', cancelledByName: 'Dora Disponent' }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByTestId('inventory-count-history-cancelled')).toContainText('von Dora Disponent am 06.12.2026')
    await expect(page.getByTestId('inventory-count-history-posted')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-history-cancelled-de-1280')
  })

  for (const width of [375, 1280]) {
    test(`${width}px: a count without a user name shows System, never an empty name or an e-mail (AUT-2558)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await mockCounts(page, countIn('POSTED', { createdByName: null, postedAt: '2026-12-07T10:15:00.000Z', postedByName: null }))
      await page.goto(`/inventory-counts/${COUNT_ID}`)

      const posted = page.getByTestId('inventory-count-history-posted')
      await expect(posted).toContainText('von System am 07.12.2026')
      await expect(page.getByTestId('inventory-count-history')).not.toContainText('@')
      await attach(page, testInfo, `inventory-count-history-no-names-de-${width}`)
    })
  }

  test('four-eyes: posting the count you completed is refused with the localized message and stays COMPLETED', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COMPLETED', { completedAt: '2026-12-06T09:30:00.000Z', completedByName: 'Ana Admin' }))
    await page.route(`**/api/inventory-counts/${COUNT_ID}/post`, (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'INVENTORY_COUNT_FOUR_EYES_REQUIRED' }) }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true }).click()

    const refusal = page.getByRole('dialog').getByTestId('inventory-count-post-error')
    await expect(refusal).toBeVisible()
    await expect(refusal).toContainText(/muss eine zweite Person buchen/)
    expect(mock.count.status).toBe('COMPLETED')
    await attach(page, testInfo, 'inventory-count-four-eyes-refused-de-1280')
    expect(errors.errors.filter((e) => !e.startsWith('409'))).toEqual([])
  })
})

test.describe('Stock history shows names only, no System placeholder (AUT-2558, AUT-2562)', () => {
  for (const width of [375, 1280]) {
    test(`${width}px: the stock history shows the display name and never a System placeholder, never an e-mail`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const flow = collectFlowErrors(page)
      await mockCounts(page, null)
      const item = createMockInventoryItem({ id: 'e42e7a83-92a2-5de2-b885-8761da9bb952', sku: 'FILTER-01', name: 'Oil Filter' })
      const base = { quantity: '1', type: 'ADJUSTMENT', reference_id: null, reference: null, cost_basis: '5', extended_value: '5', item: { sku: item.sku, name: item.name }, location: { name: 'BIN-A1' } }
      const rows = [
        { ...base, id: 't1', createdAt: '2026-12-07T10:15:00.000Z', created_by_name: 'Anna Huber' },
        { ...base, id: 't2', createdAt: '2026-12-07T09:15:00.000Z', created_by_name: null },
      ]
      await page.route(/\/api\/inventory\/[^/]+\/history/, (route) => route.fulfill({ json: inventoryHistoryPage(rows) }))
      await page.route(/\/api\/inventory\/[^/]+\/(stock-by-location|stock-other-sites)/, (route) => route.fulfill({ json: [] }))
      await page.route(/\/api\/inventory\/e42e7a83-92a2-5de2-b885-8761da9bb952(\?.*)?$/, (route) => route.fulfill({ json: { ...item, cost_price: 5 } }))
      await page.goto('/inventory/e42e7a83-92a2-5de2-b885-8761da9bb952/ledger')

      await expect(page.getByText('Anna Huber').locator('visible=true').first()).toBeVisible()
      // The system-booked row shows no author line and no "System" placeholder.
      await expect(page.getByText(deInventory.ledger.systemUser, { exact: true })).toHaveCount(0)
      expect(await page.locator('main').textContent()).not.toContain('@')
      if (width < 600) expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await attach(page, testInfo, `stock-history-names-de-${width}`)
      expect(flow.errors).toEqual([])
    })
  }
})

test.describe('Inventory counts (AUT-1197): create, open, count, review, complete, post, cancel', () => {
  test('Scenario 1: an admin creates and opens a count for one warehouse and lines appear with expected quantities', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, null)
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(T.create.scope).click()
    await page.getByRole('option', { name: T.scope.WAREHOUSE, exact: true }).click()
    await dialog.getByLabel(T.create.warehouse).click()
    await page.getByRole('option', { name: /WH-1/ }).click()
    await dialog.getByRole('button', { name: T.create.submit }).click()

    await expect(page).toHaveURL(`/inventory-counts/${COUNT_ID}`)
    expect(mock.created[0]).toMatchObject({ scope: 'WAREHOUSE', rootLocationId: 'wh-1', blindCount: false })
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(0)
    await page.getByRole('button', { name: T.actions.open, exact: true }).click()

    const lines = page.getByTestId('inventory-count-line')
    await expect(lines).toHaveCount(2)
    await expect(lines.first()).toContainText('FILTER-01')
    await expect(lines.first().getByTestId('inventory-count-expected')).toHaveText('10')
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-opened-lines-de-1280')
  })

  test('Scenario 2: a line with two entries shows both in the trail with user and time', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '2') }).click()

    const entries = page.getByTestId('inventory-count-entry')
    await expect(entries).toHaveCount(2)
    await expect(entries.first()).toContainText('Ana Admin')
    await expect(entries.first()).toContainText('05.12.2026')
    await expect(entries.last()).toContainText('Ben Berger')
    await expect(entries.last()).toContainText(T.detail.sourceScanner)
    await expect(page.getByTestId('inventory-count-counter')).toHaveCount(2)
    await attach(page, testInfo, 'inventory-count-entry-trail-de-1280')
  })

  test('web entry: a counted quantity is written as an entry and shown on the line', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2')).fill('3')
    await page.getByRole('button', { name: T.detail.enter }).nth(1).click()

    await expect(page.getByTestId('inventory-count-line').nth(1)).toContainText('-1')
    await expect(page.getByTestId('inventory-count-line').nth(1)).not.toContainText(T.detail.unvalued)
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/lines/count-line-2/entries`)
    await attach(page, testInfo, 'inventory-count-web-entry-de-1280')
  })

  test('AUT-2368: a real 0 entered on a line stays "Web" in the trail and gets no assumed-0 badge', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2')).fill('0')
    await page.getByRole('button', { name: T.detail.enter }).nth(1).click()

    const brake = page.getByTestId('inventory-count-line').nth(1)
    await brake.getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '1') }).click()
    const entry = brake.getByTestId('inventory-count-entry')
    await expect(entry).toHaveCount(1)
    await expect(entry).toContainText(T.detail.sourceWeb)
    await expect(entry).not.toContainText(T.detail.sourceAssumedZero)
    await expect(brake.getByTestId('inventory-count-entry-assumed-zero')).toHaveCount(0)
    await expect(brake.getByTestId('inventory-count-assumed-zero-badge')).toHaveCount(0)
    await entry.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-real-zero-trail-de-1280')
  })

  test('AUT-2117 scan mode: Enter on a unique match focuses the quantity, Erfassen gives a receipt and focus returns to search (keyboard only)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('BRAKE-02')
    await search.press('Enter')
    const quantity = page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2'))
    await expect(quantity).toBeFocused()
    await page.keyboard.type('3')
    await page.keyboard.press('Enter')

    await expect(page.getByText('BRAKE-02 @ BIN-B2: 3 erfasst')).toBeVisible()
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/lines/count-line-2/entries`)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-scan-receipt-de-768')
  })

  test('AUT-2117 list mode: a direct entry on page 2 keeps the page, the search text and the focus on the quantity', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const lines = Array.from({ length: 120 }, (_, index) =>
      createMockInventoryCountLine({ id: `bulk-${index}`, sku: `BULK-${String(index).padStart(3, '0')}`, locationCode: `BIN-${index}` }),
    )
    const mock = await mockCounts(page, countIn('OPEN', { lines, lineCount: 120 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('BULK-0')
    await page.getByRole('button', { name: T.detail.next }).click()
    const pageLabel = T.detail.pageOf.replace('{{page}}', '2').replace('{{total}}', '2')
    await expect(page.getByTestId('inventory-count-page')).toHaveText(pageLabel)
    const quantity = page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BULK-060').replace('{{location}}', 'BIN-60'))
    await quantity.fill('4')
    await quantity.press('Enter')

    await expect(page.getByText('BULK-060 @ BIN-60: 4 erfasst')).toBeVisible()
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/lines/bulk-60/entries`)
    await expect(page.getByTestId('inventory-count-page')).toHaveText(pageLabel)
    await expect(search).toHaveValue('BULK-0')
    await expect(search).not.toBeFocused()
  })

  test('AUT-2117 scan mode: several matches are chosen with the arrow keys before Enter focuses the quantity', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('BIN')
    await search.press('Enter')
    await expect(search).toBeFocused()
    await search.press('ArrowDown')
    await search.press('ArrowDown')
    await expect(page.getByTestId('inventory-count-line').nth(1)).toHaveAttribute('aria-current', 'true')
    await attach(page, testInfo, 'inventory-count-scan-arrow-select-de-768')
    await search.press('Enter')
    await expect(page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2'))).toBeFocused()
  })

  test('AUT-2117 scan mode empty state: Enter without a match keeps focus in the search and shows no matches', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('NOPE-999')
    await search.press('Enter')
    await expect(page.getByText(T.detail.noMatches)).toBeVisible()
    await expect(search).toBeFocused()
    await attach(page, testInfo, 'inventory-count-scan-no-match-de-768')
  })

  test('AUT-2117 scan mode error state: a refused entry shows an error, no receipt, and the quantity stays', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockCounts(page, countIn('COUNTING'))
    await page.route(/\/lines\/count-line-2\/entries$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('BRAKE-02')
    await search.press('Enter')
    await page.keyboard.type('3')
    await page.keyboard.press('Enter')
    await expect(page.getByText(T.errors.entryFailed)).toBeVisible()
    await expect(page.getByText('BRAKE-02 @ BIN-B2: 3 erfasst')).toHaveCount(0)
    await expect(page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2'))).toHaveValue('3')
    await attach(page, testInfo, 'inventory-count-scan-entry-error-de-768')
  })

  test('large count: only one page of 50 lines is rendered and search narrows it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const lines = Array.from({ length: 120 }, (_, index) =>
      createMockInventoryCountLine({ id: `bulk-${index}`, sku: `BULK-${String(index).padStart(3, '0')}`, locationCode: `BIN-${index}` }),
    )
    await mockCounts(page, countIn('OPEN', { lines, lineCount: 120 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByTestId('inventory-count-line')).toHaveCount(50)
    await expect(page.getByTestId('inventory-count-page')).toHaveText(T.detail.pageOf.replace('{{page}}', '1').replace('{{total}}', '3'))
    await attach(page, testInfo, 'inventory-count-lines-page-1-de-1280')
    await page.getByRole('button', { name: T.detail.next }).click()
    await page.getByRole('button', { name: T.detail.next }).click()
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(20)
    await page.getByLabel(T.detail.searchPlaceholder).fill('BULK-007')
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
  })

  test('Scenario 3: a posting blocked by reserved stock names the lines and nothing posts', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED'), { blockPost: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true }).click()

    const blocked = page.getByTestId('inventory-count-blocked')
    await expect(blocked).toContainText('FILTER-01 @ BIN-A1')
    await expect(blocked).toContainText('BRAKE-02 @ BIN-B2')
    await expect(page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true })).toHaveCount(0)
    expect(mock.count.status).toBe('COMPLETED')
    await attach(page, testInfo, 'inventory-count-post-blocked-de-1280')

    mock.blockPost = false
    await page.getByRole('dialog').getByRole('button', { name: DE_COMMON_ACTIONS.close, exact: true }).first().click()
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByText(DE_STATUS.POSTED, { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.post, exact: true })).toHaveCount(0)
  })

  test('AUT-3152: a line below reserved is named with its order before booking and the others are booked at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const mock = await mockCounts(page, countIn('COMPLETED'), {
      preview: {
        positionCount: 1,
        totalValue: '-5',
        effectiveDate: '2026-12-05',
        movementsSinceEffectiveDate: 0,
        blockedValue: '-92',
        blocked: [{ lineId: 'count-line-2', sku: 'BRAKE-02', locationCode: 'BIN-B2', reservedQuantity: '4', quantityAfterPosting: '2', orders: [{ kind: 'WORKSHOP', orderId: 'wo-1', orderNumber: 'WO-2026-0070', quantity: '4' }] }],
      },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()

    const dialog = page.getByRole('dialog')
    const panel = dialog.getByTestId('inventory-count-reserved-blocked')
    await expect(panel).toContainText('BRAKE-02 @ BIN-B2')
    await expect(panel.getByRole('link', { name: /WO-2026-0070/ })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(await controlsShorterThan44(panel)).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await attach(page, testInfo, 'inventory-count-post-reserved-blocked-de-375')

    await dialog.getByRole('button', { name: deInventory.inventoryCounts.post.postOthers, exact: true }).click()
    await expect(page.getByText(/IV-2026-0002/)).toBeVisible()
    expect(mock.postBodies).toEqual([{ recountLineIds: ['count-line-2'], postingDay: 'TODAY' }])
    expect(errors).toEqual([])
  })

  test('AUT-2113: line and dialog show the same booked value with its source', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = trackErrors(page)
    await mockCounts(page, countIn('COMPLETED'), { preview: { positionCount: 1, totalValue: '-5', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 } })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const value = await page.getByTestId('inventory-count-value').first().innerText()
    expect(value).toContain(T.detail.valueSource.AVG)
    const amount = value.split(' · ')[0]
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(amount)
    await attach(page, testInfo, 'inventory-count-value-source-de-1280')
    expect(errors).toEqual([])
  })

  test('AUT-2113: a differing line without valuation basis is flagged before posting and cannot be posted', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const count = countIn('COMPLETED')
    count.lines = count.lines.map((line) => (line.id === 'count-line-2' ? { ...line, countedQty: '3' } : line))
    const mock = await mockCounts(page, count)
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-value').nth(1)).toHaveText(T.detail.unvalued)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()

    const blocked = page.getByTestId('inventory-count-blocked')
    await expect(blocked).toContainText(T.post.blockedNoValuation)
    await expect(blocked).toContainText('BRAKE-02 @ BIN-B2')
    await expect(page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true })).toHaveCount(0)
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/post`)
    await attach(page, testInfo, 'inventory-count-post-no-valuation-de-375')
    expect(errors).toEqual([])
  })

  test('AUT-2366: a line another count already posted is marked, the dialog names it, Buchen is gone and the line goes back to counting', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const count = countIn('COMPLETED')
    count.lines = count.lines.map((line) => (line.id === 'count-line-1' ? { ...line, onHandAtCount: '8', bookingDifference: '1', alreadyBookedByCountNumber: 'IV-2026-0018' } : line))
    const mock = await mockCounts(page, count, {
      preview: { positionCount: 0, totalValue: '0', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0, alreadyBooked: [{ lineId: 'count-line-1', sku: 'FILTER-01', locationCode: 'BIN-A1', bookedByCountNumber: 'IV-2026-0018' }] },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const line = page.getByTestId('inventory-count-line').first()
    await expect(line.getByTestId('inventory-count-already-booked')).toContainText('IV-2026-0018')
    await expect(line.getByTestId('inventory-count-difference')).not.toHaveText('+1')
    await expect(page.getByTestId('inventory-count-summary-differences')).toHaveText('0')
    await expect(page.getByTestId('inventory-count-summary-balance')).toContainText('0,00')
    await line.getByTestId('inventory-count-already-booked').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await attach(page, testInfo, 'inventory-count-already-booked-line-de-375')

    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    const block = page.getByTestId('inventory-count-already-booked-block')
    await expect(block).toContainText(T.post.blockedAlreadyBooked)
    await expect(block).toContainText('FILTER-01 @ BIN-A1 · IV-2026-0018')
    await expect(page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true })).toHaveCount(0)
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/post`)
    await attach(page, testInfo, 'inventory-count-post-already-booked-de-375')

    await page.getByTestId('inventory-count-recount-blocked').click()
    await expect.poll(() => mock.recounts).toEqual([['count-line-1']])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('AUT-2112: stock moved after opening: the line and the post dialog use the stock at counting, not the opening quantity', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const moved = createMockInventoryCountLine({ expectedQtySnapshot: '10', onHandAtCount: '12', bookingDifference: '0', countedQty: '12', entries: ENTRIES })
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: [moved], lineCount: 1, countedLineCount: 1 }), {
      preview: { positionCount: 1, totalValue: '16', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const line = page.getByTestId('inventory-count-line').first()
    await expect(line.getByTestId('inventory-count-expected')).toHaveText('10')
    await expect(line.getByTestId('inventory-count-on-hand')).toHaveText('12')
    await expect(line.getByTestId('inventory-count-difference')).toHaveText('0')
    await expect(line.getByTestId('inventory-count-moved')).toContainText('+2')
    await attach(page, testInfo, 'inventory-count-moved-line-de-1280')

    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByTestId('inventory-count-post-summary')).toContainText('1 Position')
    await expect(page.getByTestId('inventory-count-post-summary')).toContainText('16,00')
    await expect.poll(() => mock.calls).toContain(`GET /${COUNT_ID}/posting-preview`)
    await attach(page, testInfo, 'inventory-count-post-dialog-preview-de-1280')
  })

  test('AUT-2112: after posting the line shows the booked difference; a failing preview blocks Buchen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const booked = createMockInventoryCountLine({ expectedQtySnapshot: '10', onHandAtCount: '12', bookingDifference: '-4', countedQty: '8', entries: ENTRIES })
    await mockCounts(page, countIn('POSTED', { lines: [booked], lineCount: 1, countedLineCount: 1 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-difference').first()).toHaveText('-4')
    await page.getByTestId('inventory-count-difference').first().evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await attach(page, testInfo, 'inventory-count-posted-booked-difference-de-375')

    await mockCounts(page, countIn('COMPLETED'), { preview: 'fail' })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true })).toBeDisabled()
    await attach(page, testInfo, 'inventory-count-post-preview-error-de-375')
  })

  test('AUT-2125: surplus and shortage are shown apart from the balance in the detail and the post dialog, differences sort by value', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = trackErrors(page)
    const small = createMockInventoryCountLine({ id: 'line-small', sku: 'SMALL-01', expectedQtySnapshot: '10', countedQty: '11', unitCost: '1', entries: ENTRIES })
    const over = createMockInventoryCountLine({ id: 'line-over', sku: 'OVER-02', expectedQtySnapshot: '0', countedQty: '80', unitCost: '10', entries: ENTRIES })
    const short = createMockInventoryCountLine({ id: 'line-short', sku: 'SHORT-03', expectedQtySnapshot: '80', countedQty: '0', unitCost: '10', entries: ENTRIES })
    await mockCounts(page, countIn('COMPLETED', { lines: [small, over, short], lineCount: 3, countedLineCount: 3 }), {
      preview: {
        positionCount: 3,
        totalValue: '1',
        effectiveDate: '2026-12-05',
        movementsSinceEffectiveDate: 0,
        surplusCount: 2,
        surplusValue: '801',
        shortageCount: 1,
        shortageValue: '-800',
        topDeviations: [
          { lineId: 'line-over', difference: '80', value: '800' },
          { lineId: 'line-short', difference: '-80', value: '-800' },
          { lineId: 'line-small', difference: '1', value: '1' },
        ],
      },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByTestId('inventory-count-summary-surplus')).toHaveText(/^\+.*801,00$/)
    await expect(page.getByTestId('inventory-count-summary-shortage')).toHaveText(/^[-−].*800,00$/)
    await expect(page.getByTestId('inventory-count-summary-balance')).toHaveText(/^\+.*1,00$/)
    await expect(page.getByTestId('inventory-count-summary-differences')).toHaveText('3')
    await expect(page.getByTestId('inventory-count-summary-uncounted')).toHaveText('0')
    await expect(page.getByTestId('inventory-count-line').first()).toContainText('SMALL-01')

    await page.getByTestId('inventory-count-sort').click()
    await page.getByRole('option', { name: T.detail.sorts.value }).click()
    await expect(page.getByTestId('inventory-count-line').first()).toContainText('OVER-02')
    await expect(page.getByTestId('inventory-count-line').last()).toContainText('SMALL-01')
    await attach(page, testInfo, 'inventory-count-summary-sorted-de-375')

    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByTestId('inventory-count-post-surplus')).toHaveText(/^\+.*801,00$/)
    await expect(page.getByTestId('inventory-count-post-shortage')).toHaveText(/^[-−].*800,00$/)
    await expect(page.getByTestId('inventory-count-post-top').getByRole('listitem')).toHaveCount(3)
    await expect(page.getByTestId('inventory-count-post-top').getByRole('listitem').first()).toContainText('OVER-02')
    await attach(page, testInfo, 'inventory-count-post-balance-de-375')
    expect(errors).toEqual([])
  })

  test('AUT-2133: posting confirms the number of corrections and posted lines link to the item ledger', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COMPLETED'), { preview: { positionCount: 1, totalValue: '-5', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 } })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-ledger-link')).toHaveCount(0)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true }).click()

    await expect(page.getByText('1 Korrektur gebucht.')).toBeVisible()
    await expect(page.getByTestId('inventory-count-history-posted')).toBeVisible()
    await attach(page, testInfo, 'inventory-count-post-toast-de-375')

    const link = page.getByTestId('inventory-count-ledger-link').first()
    await expect(link).toHaveText('Buchung ansehen')
    await expect(link).toHaveAttribute('href', /\/inventory\/[^/]+\/ledger$/)
    await link.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-posted-ledger-link-de-375')

    const item = createMockInventoryItem({ id: 'e42e7a83-92a2-5de2-b885-8761da9bb952', sku: 'FILTER-01', name: 'Oil Filter' })
    const reference = { kind: 'INVENTORY_COUNT', number: 'IV-2026-0001', document_id: COUNT_ID }
    const row = { id: 't1', quantity: '-1', type: 'ADJUSTMENT', reference_id: 'IV-2026-0001', reference, cost_basis: '5', extended_value: '-5', createdAt: '2026-12-07T10:15:00.000Z', item: { sku: item.sku, name: item.name }, location: { name: 'BIN-A1' } }
    await page.route(/\/api\/inventory\/[^/]+\/history/, (route) => route.fulfill({ json: inventoryHistoryPage([row]) }))
    await page.route(/\/api\/inventory\/[^/]+\/(stock-by-location|stock-other-sites)/, (route) => route.fulfill({ json: [] }))
    await page.route(/\/api\/inventory\/e42e7a83-92a2-5de2-b885-8761da9bb952(\?.*)?$/, (route) => route.fulfill({ json: { ...item, cost_price: 5 } }))
    await link.click()
    const back = page.getByRole('link', { name: 'Inventur IV-2026-0001' }).first()
    await expect(back).toHaveAttribute('href', `/inventory-counts/${COUNT_ID}`)
    expect(await pageOverflow(page)).toBe(0)
    await back.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-ledger-back-link-de-375')
    await back.click()
    await expect(page).toHaveURL(new RegExp(`/inventory-counts/${COUNT_ID}$`))
    expect(flow.errors).toEqual([])
  })

  test('Scenario 4: a back-office user without stock.adjust does not see Buchen', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.post, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: T.actions.cancel, exact: true })).toHaveCount(0)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-no-post-without-adjust-de-1280')
  })

  test('AUT-2121: a completed count is cancelled by stock.adjust only, with its reason shown', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await cancelWithReason(page, 'Falscher Standort gezählt')

    await expect(page.getByText(DE_STATUS.CANCELLED, { exact: true })).toBeVisible()
    await expect(page.getByTestId('inventory-count-cancel-reason')).toHaveText(`${T.detail.cancelReason}: Falscher Standort gezählt`)
    expect(mock.cancelBodies).toEqual([{ reason: 'Falscher Standort gezählt' }])
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-completed-cancelled-by-admin-de-1280')
  })

  for (const width of [375, 1280]) {
    test(`AUT-2562: a draft count without lines shows no "Noch keine Zähler" and no "Nach dem Öffnen" text at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await mockCounts(page, countIn('DRAFT', { lines: [], lineCount: 0, countedLineCount: 0 }))
      await page.goto(`/inventory-counts/${COUNT_ID}`)
      await expect(page.getByTestId('inventory-count-progress')).toBeVisible()
      await expect(page.getByText('Noch keine Zähler')).toHaveCount(0)
      await expect(page.getByText(/Nach dem Öffnen erscheinen die Positionen/)).toHaveCount(0)
      await expect(page.getByTestId('inventory-count-empty')).toHaveCount(0)
      await attach(page, testInfo, `inventory-count-draft-no-empty-texts-de-${width}`)
    })
  }

  test('AUT-2129: void button and status share one term; an empty count loses nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('DRAFT'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(T.actions.cancel).toBe('Inventur stornieren')
    await page.getByRole('button', { name: T.actions.cancel, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: T.cancelConfirm.title })).toBeVisible()
    await expect(dialog.getByTestId('inventory-count-cancel-lost')).toHaveText(T.cancelConfirm.lostNone)
    await attach(page, testInfo, 'inventory-count-void-dialog-nothing-counted-de-1280')
    await dialog.getByLabel(T.cancelConfirm.reasonLabel).fill('Test')
    await dialog.getByRole('button', { name: T.cancelConfirm.confirm, exact: true }).click()
    await expect(page.getByText(DE_STATUS.CANCELLED, { exact: true })).toBeVisible()
    expect(DE_STATUS.CANCELLED).toBe('Storniert')
  })

  test('AUT-2121: a counter cancels before review; the reason is mandatory', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.cancel, exact: true }).click()
    await attach(page, testInfo, 'inventory-count-counting-cancel-visible-for-counter-de-1280')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('inventory-count-cancel-lost')).toHaveText('1 gezählte Position geht verloren.')
    await attach(page, testInfo, 'inventory-count-void-dialog-lost-count-de-1280')
    await dialog.getByRole('button', { name: T.cancelConfirm.confirm, exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText(T.cancelConfirm.reasonRequired)
    expect(mock.cancelBodies).toEqual([])
    await attach(page, testInfo, 'inventory-count-cancel-reason-required-de-1280')

    await dialog.getByLabel(T.cancelConfirm.reasonLabel).fill('Zählung doppelt angelegt')
    await dialog.getByRole('button', { name: T.cancelConfirm.confirm, exact: true }).click()
    await expect(page.getByText(DE_STATUS.CANCELLED, { exact: true })).toBeVisible()
    expect(mock.cancelBodies).toEqual([{ reason: 'Zählung doppelt angelegt' }])
    expect(flow.errors).toEqual([])
  })

  test('anti-criterion: completing a count does not post it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.complete.asZero, exact: true }).click()

    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/post`)
    await expect(page.getByRole('button', { name: T.actions.post, exact: true })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-completed-not-posted-de-1280')
  })

  test('AUT-2114 scenario 1: completing with an uncounted line asks first and "Zurück zum Zählen" changes nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: T.complete.title })).toBeVisible()
    await expect(dialog.getByTestId('inventory-count-complete-uncounted')).toHaveText(T.complete.uncounted.replace('{{count}}', '1').replace('{{total}}', String(countIn('COUNTING').lines.length)))
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/complete`)
    await attach(page, testInfo, 'inventory-count-complete-uncounted-prompt-de-1280')

    await dialog.getByRole('button', { name: T.complete.back, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/complete`)
    await attach(page, testInfo, 'inventory-count-complete-back-to-counting-de-1280')
  })

  test('AUT-2114 scenario 2: "Nur ungezählt" closes the prompt and filters the list to the open line', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.complete.showUncounted, exact: true }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await expect(page.getByTestId('inventory-count-line')).toContainText('BRAKE-02')
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/complete`)
    await attach(page, testInfo, 'inventory-count-complete-only-uncounted-de-1280')
  })

  test('AUT-2114 scenario 3: "Als 0 zählen" completes with the decision and the 0 shows in the count trail', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.complete.asZero, exact: true }).click()

    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    expect(mock.completeBodies).toEqual([{ uncountedAsZero: true }])
    const brake = page.getByTestId('inventory-count-line').nth(1)
    await expect(brake).toContainText('BRAKE-02')
    await brake.getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '1') }).click()
    await expect(brake.getByTestId('inventory-count-entry')).toHaveCount(1)
    await expect(brake.getByTestId('inventory-count-entry')).toContainText('0')
    await expect(brake.getByTestId('inventory-count-entry')).toContainText(T.detail.sourceAssumedZero)
    await expect(brake.getByTestId('inventory-count-entry-assumed-zero')).toHaveText(T.detail.sourceAssumedZero)
    await expect(brake.getByTestId('inventory-count-assumed-zero-badge')).toHaveText(T.detail.assumedZeroBadge)
    await expect(page.getByTestId('inventory-count-line').first().getByTestId('inventory-count-assumed-zero-badge')).toHaveCount(0)
    await brake.getByTestId('inventory-count-entry').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-complete-as-zero-trail-de-1280')
  })

  test('AUT-2114 scenario 4: a fully counted count completes at once without a prompt', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const lines = countIn('COUNTING').lines.map((l) => ({ ...l, countedQty: '10' }))
    const mock = await mockCounts(page, countIn('COUNTING', { lines, countedLineCount: 2, finishedCounterIds: ['u1', 'u2'] }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(mock.completeBodies).toEqual([null])
    await attach(page, testInfo, 'inventory-count-complete-all-counted-de-1280')
  })

  test('AUT-2114 error state: a 409 from the server (lines uncounted meanwhile) shows the localized message and the count stays open', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const lines = countIn('COUNTING').lines.map((l) => ({ ...l, countedQty: '10' }))
    const mock = await mockCounts(page, countIn('COUNTING', { lines, countedLineCount: 2, finishedCounterIds: ['u1', 'u2'] }))
    mock.forceUncounted = true
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    await expect(page.getByText(/Abschließen nicht möglich: 1 ungezählt/)).toBeVisible()
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-complete-409-de-1280')
  })

  test('AUT-2114 scenario 5: the post dialog names the uncounted lines of a completed count', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()

    await expect(page.getByTestId('inventory-count-post-uncounted')).toHaveText(T.post.uncounted_one.replace('{{count}}', '1'))
    await attach(page, testInfo, 'inventory-count-post-uncounted-de-1280')
  })

  test('AUT-2114 scenario 6: the prompt at 375 px has no overflow and 44 px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: T.complete.asZero, exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await attach(page, testInfo, 'inventory-count-complete-uncounted-prompt-de-375')
  })

  test('AUT-2118: the detail list and the printed count sheet follow the walking order and the sheet groups per bin with page numbers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    // The server sends the lines in walking order (bin, then part number); the page keeps that order.
    const walking = [
      createMockInventoryCountLine({ id: 'w1', sku: 'AAA-1', itemName: 'Filter', locationCode: 'A01' }),
      createMockInventoryCountLine({ id: 'w2', sku: 'AAA-2', itemName: 'Pad', locationCode: 'A01' }),
      createMockInventoryCountLine({ id: 'w3', sku: 'BBB-1', itemName: 'Belt', locationCode: 'A02' }),
      createMockInventoryCountLine({ id: 'w4', sku: 'CCC-1', itemName: 'Lamp', locationCode: 'GEN' }),
    ]
    const { errors } = collectFlowErrors(page)
    await mockCounts(page, countIn('COUNTING', { lines: walking, lineCount: 4, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(4)
    await expect(page.getByTestId('inventory-count-line').first()).toContainText('AAA-1')
    await expect(page.getByTestId('inventory-count-line').last()).toContainText('CCC-1')
    await attach(page, testInfo, 'inventory-count-walking-order-de-1280')

    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByTestId('inventory-count-print-sheet')
    await expect(sheet).toBeVisible()
    const bins = sheet.getByTestId('inventory-count-print-bin')
    await expect(bins).toHaveCount(3)
    await expect(bins.nth(0).locator('tr[data-bin-heading]')).toHaveText('A01')
    await expect(bins.nth(0).locator('tr')).toHaveCount(3)
    await expect(bins.nth(2).locator('tr[data-bin-heading]')).toHaveText('GEN')
    await expect(sheet).toContainText(T.print.signature)
    const printCss = await sheet.locator('xpath=preceding-sibling::style').evaluate((node) => node.textContent ?? '')
    expect(printCss).toContain(`"${T.print.page} " counter(page) " / " counter(pages)`)
    await testInfo.attach('inventory-count-print-grouped-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('AUT-2116 scenario 1: a blind count entry far off the expected quantity asks for a recount without revealing it, the same quantity again confirms', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const field = page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2'))
    const line = page.getByTestId('inventory-count-line').nth(1)
    await field.fill('25')
    await line.getByRole('button', { name: T.detail.enter }).click()
    await expect(line.getByTestId('inventory-count-implausible')).toContainText(T.detail.implausibleBadge)
    await expect(line.getByTestId('inventory-count-expected')).toHaveText(T.detail.hidden)
    await attach(page, testInfo, 'inventory-count-implausible-blind-de-1280')
    await field.fill('25')
    await line.getByRole('button', { name: T.detail.enter }).click()
    await expect(line.getByTestId('inventory-count-implausible')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-implausible-confirmed-de-1280')
    expect(flow.errors).toEqual([])
  })

  test('AUT-2116 scenario 2: conspicuous lines are marked in the review and the filter shows only them', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const base = countIn('COMPLETED')
    const lines = base.lines.map((l, index) => (index === 1 ? { ...l, countedQty: '25', implausible: true } : l))
    await mockCounts(page, { ...base, lines })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-implausible')).toHaveCount(1)
    await page.getByLabel(T.detail.filter, { exact: true }).click()
    await page.getByRole('option', { name: T.detail.filters.implausible, exact: true }).click()
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await expect(page.getByTestId('inventory-count-line')).toContainText('BRAKE-02')
    await expect(page.getByTestId('inventory-count-implausible')).not.toContainText(T.detail.implausibleConfirm)
    await attach(page, testInfo, 'inventory-count-implausible-filter-de-1280')
  })

  test('AUT-2116 empty state: the filter without conspicuous lines shows no matches', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.filter, { exact: true }).click()
    await page.getByRole('option', { name: T.detail.filters.implausible, exact: true }).click()
    await expect(page.getByText(T.detail.noMatches)).toBeVisible()
    await attach(page, testInfo, 'inventory-count-implausible-filter-empty-de-1280')
  })

  test('AUT-2116 phone: the notice at 375 px has no overflow and 44 px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2')).fill('25')
    await page.getByTestId('inventory-count-line').nth(1).getByRole('button', { name: T.detail.enter }).click()
    await expect(page.getByTestId('inventory-count-implausible')).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.getByTestId('inventory-count-line').nth(1))).toEqual([])
    await attach(page, testInfo, 'inventory-count-implausible-de-375')
  })

  test('anti-criterion: a blind count never shows expected quantities while counting', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const expected = page.getByTestId('inventory-count-expected')
    await expect(expected).toHaveCount(2)
    for (const cell of await expected.all()) await expect(cell).toHaveText(T.detail.hidden)
    await attach(page, testInfo, 'inventory-count-blind-hidden-expected-de-1280')
  })

  test('AUT-2134 scenario 1: a manager with stock.adjust sees the blind-count hint, a non-blind count shows none', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const hint = page.getByTestId('inventory-count-blind-hint')
    await expect(hint).toBeVisible()
    await hint.click()
    await expect(page.getByText(T.detail.blindScopeHint)).toBeVisible()
    await expect(page.getByText(T.detail.blindScopeHint)).toContainText('Teileliste')
    await expect(page.getByText(T.detail.blindScopeHint)).toContainText('Suche')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-count-blind-hint-de-375')

    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByTestId('inventory-count-blind-hint')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-no-blind-hint-de-375')
    expect(flow.errors).toEqual([])
  })

  test('AUT-2134 role matrix: a user without stock.adjust sees no blind-count hint', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    const flow = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByTestId('inventory-count-blind-hint')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-blind-no-hint-sales-de-1280')
    expect(flow.errors).toEqual([])
  })

  test('cancel: a count is cancelled after confirmation', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await cancelWithReason(page, 'Zählung verworfen')

    await expect(page.getByText(DE_STATUS.CANCELLED, { exact: true })).toBeVisible()
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/cancel`)
    await attach(page, testInfo, 'inventory-count-cancelled-de-1280')
  })

  test('empty and error states: the list shows no rows and a failing detail shows not found', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, null)
    await page.goto('/inventory-counts')
    await expect(page.getByRole('heading', { name: T.list.title, exact: true })).toBeVisible()
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-counts-list-empty-de-1280')

    await page.goto('/inventory-counts/does-not-exist')
    await expect(page.getByText(T.detail.notFound)).toBeVisible()
    await attach(page, testInfo, 'inventory-count-not-found-de-1280')
  })

  test('Cmd+K: the list page and Inventur anlegen are reachable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    )
    await page.goto('/inventory-counts')
    await expect(page.getByRole('heading', { name: T.list.title, exact: true })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('option', { name: T.list.newCount })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-palette-create-de-1280')
    await page.getByRole('option', { name: T.list.newCount }).click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: T.create.title })).toBeVisible()
  })

  test('Scenario 5: the list and the detail at 375 px have no horizontal overflow and 44 px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCounts(page, countIn('COUNTING', { blindCount: true }))
    await page.goto('/inventory-counts')
    await expect(page.getByRole('heading', { name: T.list.title, exact: true })).toBeVisible()
    await expect(page.getByText('IV-2026-0001').first()).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-counts-list-de-375')

    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await page.getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '2') }).first().click()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.locator('#main-content'))).toEqual([])
    await attach(page, testInfo, 'inventory-count-detail-de-375')

    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    // The checkbox box itself is small; its label row is the 44 px target.
    expect((await controlsShorterThan44(page.getByRole('dialog'))).filter((entry) => !entry.startsWith('button[inventory-count-blind]'))).toEqual([])
    expect((await page.locator('label', { has: page.getByTestId('inventory-count-blind') }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    await attach(page, testInfo, 'inventory-count-create-dialog-de-375')
  })

  test('AUT-2115 happy path: a reviewer sends the conspicuous counted line back, entries stay, counters see only that line', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await attach(page, testInfo, 'inventory-count-completed-recount-buttons-de-1280')
    await page.getByRole('button', { name: T.detail.requestRecountAria.replace('{{sku}}', 'FILTER-01').replace('{{location}}', 'BIN-A1') }).click()

    await expect.poll(() => mock.recounts).toEqual([['count-line-1']])
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
    const lines = page.getByTestId('inventory-count-line')
    await expect(lines).toHaveCount(1)
    await expect(lines.first()).toContainText('FILTER-01')
    await expect(lines.first().getByTestId('inventory-count-recount-badge')).toHaveText(T.detail.recountBadge)
    // The earlier counted quantity and both entries are still there.
    await expect(lines.first()).toContainText(`${T.detail.counted}9`)
    const trail = lines.first().getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '2') })
    await trail.click()
    await expect(page.getByTestId('inventory-count-entry')).toHaveCount(2)
    await expect(lines.first().getByRole('button', { name: T.detail.enter })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-recount-requested-entries-kept-de-1280')

    await page.getByLabel(T.detail.filter, { exact: true }).click()
    await page.getByRole('option', { name: T.detail.filters.all, exact: true }).click()
    await expect(lines).toHaveCount(2)
    expect(flow.errors).toEqual([])
  })

  test('AUT-2115 Cmd+K: a recount of a visible line is reachable from the palette', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await page.keyboard.press('ControlOrMeta+k')
    const entry = page.getByRole('option', { name: new RegExp(`${T.detail.requestRecount}: BRAKE-02 @ BIN-B2`) })
    await expect(entry).toBeVisible()
    await attach(page, testInfo, 'inventory-count-recount-palette-de-1280')
    await entry.click()

    await expect.poll(() => mock.recounts).toEqual([['count-line-2']])
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
  })

  test('AUT-2115 tablet: counters see only the requested lines at 768 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    const flagged = linesFor('COUNTING').map((l) => ({ ...l, recountRequested: l.id === 'count-line-2' }))
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COUNTING', { lines: flagged, finishedCounterIds: [] }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await expect(page.getByTestId('inventory-count-recount-badge')).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-recount-filter-de-768')
  })

  test('AUT-2115 phone: the recount button is a 44 px target at 375 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('button', { name: T.detail.requestRecount, exact: false })).toHaveCount(2)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    // The checkbox box is small; its label is the 44 px target (AUT-2367 phone test).
    expect((await controlsShorterThan44(page.locator('#main-content'))).filter((entry) => !entry.startsWith('button[inventory-count-recount-select]'))).toEqual([])
    await page.getByRole('button', { name: T.detail.requestRecount }).first().scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-recount-button-de-375')
  })

  test('AUT-2115 role matrix: a user without stock.adjust sees no recount button', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByRole('button', { name: T.detail.requestRecount, exact: false })).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-no-recount-without-adjust-de-1280')
  })

  // AUT-2367: several conspicuous lines go back for a recount in one step.
  const BULK = T.detail
  // Two lines with a difference (FILTER-01, BRAKE-02) and one that matches its expected quantity (OIL-03): selections must leave OIL-03 alone.
  const bulkLines = () => [
    ...linesFor('COMPLETED').map((l, index) => (index === 1 ? { ...l, countedQty: '7' } : l)),
    createMockInventoryCountLine({ id: 'count-line-3', sku: 'OIL-03', itemName: 'Engine Oil', locationCode: 'BIN-C3', expectedQtySnapshot: '5', countedQty: '5', entries: [], unitCost: null }),
  ]
  const oilLine = (page: Page) => page.getByTestId('inventory-count-line').filter({ hasText: 'OIL-03' })
  const oilBox = (page: Page) => page.getByRole('checkbox', { name: BULK.selectLine.replace('{{sku}}', 'OIL-03').replace('{{location}}', 'BIN-C3') })
  const bulkButton = (page: Page) => page.getByTestId('inventory-count-recount-selected')

  test('AUT-2367 happy path: two lines are selected and sent back with one request, counters see exactly those', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(3)
    await expect(bulkButton(page)).toBeDisabled()
    await expect(bulkButton(page)).toHaveText(BULK.recountSelectedNone)
    await expect(page.getByTestId('disabled-reason')).toHaveText(BULK.recountSelectHint)
    await attach(page, testInfo, 'inventory-count-bulk-recount-nothing-selected-de-1280')

    await page.getByRole('checkbox', { name: BULK.selectLine.replace('{{sku}}', 'FILTER-01').replace('{{location}}', 'BIN-A1') }).click()
    await page.getByRole('checkbox', { name: BULK.selectLine.replace('{{sku}}', 'BRAKE-02').replace('{{location}}', 'BIN-B2') }).click()
    await expect(bulkButton(page)).toHaveText(BULK.recountSelected_other.replace('{{count}}', '2'))
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-bulk-recount-two-selected-de-1280')
    await bulkButton(page).click()

    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
    expect(mock.recounts).toEqual([['count-line-1', 'count-line-2']])
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByTestId('inventory-count-recount-badge')).toHaveCount(2)
    await expect(oilLine(page)).toHaveCount(0)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-bulk-recount-requested-de-1280')
  })

  test('AUT-2367 select all differences picks every conspicuous line, clearing empties the selection', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: BULK.selectDifferences }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await expect(oilBox(page)).not.toBeChecked()
    await page.getByRole('button', { name: BULK.clearSelection }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
    await page.getByRole('button', { name: BULK.selectDifferences }).click()
    await bulkButton(page).click()
    await expect.poll(() => mock.recounts).toEqual([['count-line-1', 'count-line-2']])
    await expect(oilLine(page)).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-bulk-recount-all-differences-de-1280')
  })

  test('AUT-2367 error state: a refused bulk recount shows an error and keeps the selection', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }), { failRecount: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: BULK.selectDifferences }).click()
    await bulkButton(page).click()
    await expect(page.getByText(T.errors.recountFailed).first()).toBeVisible()
    expect(mock.count.status).toBe('COMPLETED')
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await attach(page, testInfo, 'inventory-count-bulk-recount-failed-de-1280')
  })

  test.describe('AUT-2367 touch', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

    test('AUT-2367 phone: a tap 20 px beside a line checkbox still ticks it, bulk button is 44 px at 375 px', async ({ page }, testInfo) => {
      await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }))
      await page.goto(`/inventory-counts/${COUNT_ID}`)
      expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true)
      const checkbox = oilBox(page)
      await checkbox.scrollIntoViewIfNeeded()
      const box = await checkbox.boundingBox()
      if (!box) throw new Error('checkbox not rendered')
      // Inside the 44 px hit area but well outside the 16 px box.
      await page.touchscreen.tap(box.x + box.width / 2 + 20, box.y + box.height / 2)
      await expect(checkbox).toBeChecked()
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 - 20)
      await expect(checkbox).not.toBeChecked()
      await checkbox.click()
      await expect(bulkButton(page)).toHaveText(BULK.recountSelected_one.replace('{{count}}', '1'))
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      const short = (await controlsShorterThan44(page.locator('#main-content'))).filter((entry) => !entry.startsWith('button[inventory-count-recount-select]'))
      expect(short).toEqual([])
      await checkbox.scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'inventory-count-bulk-recount-checkbox-de-375')
      await bulkButton(page).scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'inventory-count-bulk-recount-de-375')
    })
  })

  test('AUT-2367 Cmd+K: select all differences and send them back from the palette', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(3)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: new RegExp(BULK.selectDifferences) }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await expect(oilBox(page)).not.toBeChecked()
    await page.keyboard.press('ControlOrMeta+k')
    const send = page.getByRole('option', { name: new RegExp(BULK.recountSelected_other.replace('{{count}}', '2')) })
    await expect(send).toBeVisible()
    await attach(page, testInfo, 'inventory-count-bulk-recount-palette-de-1280')
    await send.click()
    await expect.poll(() => mock.recounts).toEqual([['count-line-1', 'count-line-2']])
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
  })

  test('AUT-2367 role matrix: a user without stock.adjust sees no selection or bulk button', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COMPLETED', { lines: bulkLines() }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(3)
    await expect(page.getByTestId('inventory-count-recount-bar')).toHaveCount(0)
    await expect(page.getByTestId('inventory-count-recount-select')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-bulk-recount-hidden-without-adjust-de-1280')
  })

  test('AUT-2123 scenario 1: ACCOUNTING sees the list with a nav entry, read-only', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('POSTED'))
    await page.goto('/inventory-counts')

    await expect(page.getByRole('heading', { name: T.list.title, exact: true })).toBeVisible()
    await expect(page.locator('[data-table-row="true"]')).toHaveCount(1)
    await expect(page.locator('a[href="/inventory-counts"]').first()).toBeVisible()
    await expect(page.getByRole('button', { name: T.list.newCount })).toHaveCount(0)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-counts-accounting-list-de-1280')
  })

  test('AUT-2123 scenario 2: ACCOUNTING sees a posted count with its differences but no write actions', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('POSTED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByText(T.detail.notFound)).toHaveCount(0)
    for (const name of [T.actions.post, T.actions.cancel, T.actions.open, T.actions.complete]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole('button', { name: T.detail.enter })).toHaveCount(0)
    expect(mock.calls.filter((call) => call.startsWith('POST'))).toEqual([])
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-accounting-detail-de-1280')
  })

  test('AUT-2123 scenario 3: ACCOUNTING detail at 375 px has no overflow', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCounts(page, countIn('COMPLETED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-count-accounting-detail-de-375')
  })

  test('AUT-2123 error state: a failing read shows not found and no write buttons appear', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('POSTED'), { fail: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByText(T.detail.notFound)).toBeVisible()
    for (const name of [T.actions.post, T.actions.cancel, T.actions.open, T.actions.complete]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await attach(page, testInfo, 'inventory-count-accounting-error-de-1280')
  })

  test('AUT-2115 error state: a refused recount shows an error and the count stays completed', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COMPLETED'), { failRecount: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.detail.requestRecount, exact: false }).first().click()

    await expect(page.getByText(T.errors.recountFailed).first()).toBeVisible()
    expect(mock.count.status).toBe('COMPLETED')
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await attach(page, testInfo, 'inventory-count-recount-failed-de-1280')
  })

  test('AUT-2115 empty state: the recount filter without requested lines shows no matches', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.filter, { exact: true }).click()
    await page.getByRole('option', { name: T.detail.filters.recount, exact: true }).click()
    await expect(page.getByText(T.detail.noMatches)).toBeVisible()
    await attach(page, testInfo, 'inventory-count-recount-filter-empty-de-1280')
  })

  // AUT-2119: a found item without a line is added in the web and counted in one step.
  const ADD = T.addLine
  const BINS = [
    { id: 'bin-c3', code: 'BIN-C3', name: 'Regal C3', type: 'bin', parent_id: 'wh-1' },
    { id: 'wh-1', code: 'WH-1', name: 'Hauptlager', type: 'warehouse', parent_id: null },
  ]
  const FOUND = { id: 'found-item', sku: 'FOUND-01', name: 'Bremsscheibe' }

  async function mockAddLine(page: Page, mock: Mock, options: { fail?: boolean } = {}) {
    const bodies: unknown[] = []
    const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json(BINS)))
    await page.route(/\/api\/inventory\?.*/, (route) =>
      route.fulfill(json({ data: [FOUND], meta: { total: 1, page: 1, pageSize: 8, pageCount: 1 } })),
    )
    await page.route(`**/api/inventory-counts/${COUNT_ID}/lines`, async (route) => {
      bodies.push(route.request().postDataJSON())
      if (options.fail) return route.fulfill(json({ code: 'INTERNAL_ERROR' }, 500))
      const added = createMockInventoryCountLine({ id: 'added-line', catalogItemId: FOUND.id, sku: FOUND.sku, itemName: FOUND.name, locationId: 'bin-c3', locationCode: 'BIN-C3', expectedQtySnapshot: '0', unitCost: null, unitCostSource: null, addedOnWeb: true })
      mock.count = { ...mock.count, status: 'OPEN', lines: [...mock.count.lines, added], lineCount: mock.count.lines.length + 1 }
      return route.fulfill(json(mock.count, 201))
    })
    await page.route(`**/api/inventory-counts/${COUNT_ID}/lines/added-line/entries`, async (route) => {
      const quantity = String((route.request().postDataJSON() as { quantity: number }).quantity)
      const lines = mock.count.lines.map((l) => (l.id === 'added-line' ? { ...l, countedQty: quantity, entries: [{ ...ENTRIES[0], id: 'e-web', quantity }] } : l))
      mock.count = { ...mock.count, status: 'COUNTING', lines, countedLineCount: lines.filter((l) => l.countedQty != null).length }
      return route.fulfill(json(mock.count))
    })
    return bodies
  }

  async function addFoundLine(page: Page, quantity: string) {
    await page.getByRole('button', { name: T.actions.addLine, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(ADD.itemSearchPlaceholder).fill('FOUND')
    await dialog.getByRole('button', { name: /FOUND-01/ }).click()
    await dialog.getByRole('combobox', { name: ADD.bin }).click()
    await page.getByRole('option', { name: /BIN-C3/ }).click()
    await dialog.getByLabel(ADD.quantity).fill(quantity)
    return dialog
  }

  for (const size of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
    test(`AUT-2560: WHEN the counted quantity is empty or -1 THEN the add-line button is disabled with the reason under it (${size.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(size)
      const mock = await mockCounts(page, countIn('COUNTING'))
      const bodies = await mockAddLine(page, mock)
      await page.goto(`/inventory-counts/${COUNT_ID}`)
      const dialog = await addFoundLine(page, '')
      const submit = dialog.getByRole('button', { name: ADD.submit })
      const star = (selector: string) => dialog.locator(selector).evaluate((element) => getComputedStyle(element, '::after').content)

      expect(await star('label[for="inventory-count-add-quantity"]')).toContain('*')
      expect(await star('label[for="inventory-count-add-bin"]')).toContain('*')
      await expect(submit).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(DE_INVENTORY.quantityField.required)
      await attach(page, testInfo, `inventory-count-add-line-empty-reason-de-${size.width}`)

      await dialog.getByLabel(ADD.quantity).fill('-1')
      await expect(page.getByTestId('disabled-reason')).toHaveText(DE_INVENTORY.quantityField.negative)
      await expect(submit).toBeDisabled()
      await attach(page, testInfo, `inventory-count-add-line-negative-reason-de-${size.width}`)

      await dialog.getByLabel(ADD.quantity).fill('0')
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await expect(submit).toBeEnabled()
      expect(bodies).toEqual([])
    })
  }

  test('AUT-2119: a found item without a position is added in the web, counted and marked as a web addition', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectFlowErrors(page)
    const mock = await mockCounts(page, countIn('COUNTING'))
    const bodies = await mockAddLine(page, mock)
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const dialog = await addFoundLine(page, '4')
    await attach(page, testInfo, 'inventory-count-add-line-dialog-de-1280')
    await dialog.getByRole('button', { name: ADD.submit }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    const added = page.getByTestId('inventory-count-line').filter({ hasText: 'FOUND-01' })
    await expect(added).toHaveCount(1)
    await expect(added.getByTestId('inventory-count-added')).toHaveText(T.detail.addedWeb)
    await expect(added.getByTestId('inventory-count-difference')).toHaveText('+4')
    await added.getByRole('button', { name: T.detail.showTrail.replace('{{count}}', '1') }).click()
    await expect(added.getByTestId('inventory-count-entry')).toContainText(T.detail.sourceWeb)
    expect(bodies).toEqual([{ lines: [{ catalogItemId: FOUND.id, locationId: 'bin-c3', addedOnWeb: true }] }])
    await attach(page, testInfo, 'inventory-count-added-line-web-mark-de-1280')
    expect(errors.errors).toEqual([])
  })

  test('AUT-2119 item list: items without bin stock are named and open the add dialog with the item filled in (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const mock = await mockCounts(page, countIn('OPEN', { scope: 'ITEM_LIST', itemIds: [FOUND.id], lines: [], lineCount: 0, countedLineCount: 0 }))
    await mockAddLine(page, mock)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${FOUND.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...FOUND, cost_price: 4 }) }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const note = page.getByTestId('inventory-count-items-without-stock')
    await expect(note).toContainText(T.detail.itemsWithoutStock_one.replace('{{count}}', '1'))
    await expect(note).toContainText('FOUND-01')
    await expect(note).toContainText('Bremsscheibe')
    await expect(page.getByTestId('inventory-count-empty')).toHaveCount(0)
    await expect(page.getByRole('button', { name: T.actions.addLine, exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(note)).toEqual([])
    await attach(page, testInfo, 'inventory-count-item-list-items-named-de-375')

    await note.getByRole('button', { name: /FOUND-01/ }).click()
    await expect(page.getByTestId('inventory-count-add-item')).toContainText('FOUND-01')
    await attach(page, testInfo, 'inventory-count-add-line-prefilled-item-de-375')
  })

  test('AUT-2119 item list: 12 items without stock name ten, count the rest, and the prefill survives cancel and reopen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const ids = Array.from({ length: 12 }, (_, index) => `many-${index}`)
    const mock = await mockCounts(page, countIn('OPEN', { scope: 'ITEM_LIST', itemIds: ids, lines: [], lineCount: 0, countedLineCount: 0 }))
    await mockAddLine(page, mock)
    const detailCalls: string[] = []
    await page.route(/\/api\/inventory\/many-\d+$/, (route) => {
      const id = route.request().url().split('/').pop() ?? ''
      detailCalls.push(id)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id, sku: `MANY-${id.slice(5)}`, name: `Teil ${id.slice(5)}`, cost_price: 1 }) })
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const note = page.getByTestId('inventory-count-items-without-stock')
    await expect(note.getByRole('button')).toHaveCount(10)
    await expect(page.getByTestId('inventory-count-items-without-stock-more')).toHaveText(T.detail.itemsWithoutStockMore_other.replace('{{count}}', '2'))
    expect(new Set(detailCalls).size).toBe(10)
    await attach(page, testInfo, 'inventory-count-item-list-capped-de-375')

    await note.getByRole('button', { name: /MANY-3/ }).click()
    await expect(page.getByTestId('inventory-count-add-item')).toContainText('MANY-3')
    await page.getByRole('dialog').getByRole('button', { name: DE_COMMON_ACTIONS.cancel, exact: true }).click()
    await note.getByRole('button', { name: /MANY-3/ }).click()
    await expect(page.getByTestId('inventory-count-add-item')).toContainText('MANY-3')
  })

  test('AUT-2119 empty state: a running count without lines explains why and offers the add button (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCounts(page, countIn('OPEN', { scope: 'SITE', lines: [], lineCount: 0, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByTestId('inventory-count-empty')).toHaveText(T.detail.emptyOpen)
    await expect(page.getByRole('button', { name: T.actions.addLine, exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.getByRole('button', { name: T.actions.addLine, exact: true }))).toEqual([])
    await attach(page, testInfo, 'inventory-count-empty-add-de-375')
  })

  test('AUT-2119 error state: a refused addition shows an error, keeps the dialog and adds no line', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await mockAddLine(page, mock, { fail: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const dialog = await addFoundLine(page, '4')
    await dialog.getByRole('button', { name: ADD.submit }).click()

    await expect(page.getByText(T.errors.addLineFailed).first()).toBeVisible()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await attach(page, testInfo, 'inventory-count-add-line-failed-de-1280')
  })

  test('AUT-2119 role matrix: a user without stock.count sees no add button', async ({ page }, testInfo) => {
    await setRole(page, 'DEMO')
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
    await expect(page.getByRole('button', { name: T.actions.addLine, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-no-add-without-count-de-1280')
  })

  test('AUT-2126 scenario 1: posting after the Stichtag names today as booking date and warns with the movement count', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.clock.setFixedTime(new Date('2027-01-08T10:00:00.000Z'))
    const errors = collectFlowErrors(page)
    await mockCounts(page, countIn('COMPLETED', { effectiveDate: '2026-12-31' }), {
      preview: { positionCount: 2, totalValue: '122', effectiveDate: '2026-12-31', movementsSinceEffectiveDate: 4 },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByTestId('inventory-count-post-booking-date')).toHaveText('Buchung mit heutigem Datum 08.01.2027.')
    await expect(page.getByTestId('inventory-count-post-stichtag-warning')).toHaveText('Stichtag 31.12.2026: seitdem 4 Lagerbewegungen.')
    await attach(page, testInfo, 'inventory-count-post-stichtag-warning-de-1280')
    expect(errors.errors).toEqual([])
  })

  test('AUT-2126 scenario 2: no movement since the Stichtag says so; at 375 px nothing overflows and targets are 44 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.clock.setFixedTime(new Date('2027-01-08T10:00:00.000Z'))
    await mockCounts(page, countIn('COMPLETED', { effectiveDate: '2026-12-31' }), {
      preview: { positionCount: 2, totalValue: '122', effectiveDate: '2026-12-31', movementsSinceEffectiveDate: 0 },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByTestId('inventory-count-post-stichtag-warning')).toHaveText('Stichtag 31.12.2026 weicht von heute ab. Keine Lagerbewegung seitdem.')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.getByRole('dialog'))).toEqual([])
    await attach(page, testInfo, 'inventory-count-post-stichtag-no-movements-de-375')
  })

  test('AUT-4893: a count for 31.12. posted in January proposes the count date; targets are 44 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.clock.setFixedTime(new Date('2027-01-05T10:00:00.000Z'))
    const mock = await mockCounts(page, countIn('COMPLETED', { effectiveDate: '2026-12-31' }), {
      preview: { positionCount: 2, totalValue: '122', effectiveDate: '2026-12-31', countDateBookable: true, countDateLockedUntil: null, movementsSinceEffectiveDate: 4 },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('radio', { name: 'Stichtag 31.12.2026' })).toBeChecked()
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-count-posting-date-de-375')
    await dialog.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect.poll(() => mock.postBodies).toEqual([{ recountLineIds: [], postingDay: 'COUNT_DATE' }])
  })

  test('AUT-2126 anti-criterion: on the Stichtag itself the dialog shows the booking date and no warning', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.clock.setFixedTime(new Date('2026-12-31T10:00:00.000Z'))
    await mockCounts(page, countIn('COMPLETED', { effectiveDate: '2026-12-31' }), {
      preview: { positionCount: 2, totalValue: '122', effectiveDate: '2026-12-31', movementsSinceEffectiveDate: 0 },
    })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await expect(page.getByTestId('inventory-count-post-booking-date')).toHaveText('Buchung mit heutigem Datum 31.12.2026.')
    await expect(page.getByTestId('inventory-count-post-stichtag-warning')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-post-stichtag-today-no-warning-de-1280')
  })

  test('AUT-2126 scenario 3: the list marks an unposted count past its Stichtag and not a posted one', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.clock.setFixedTime(new Date('2027-01-08T10:00:00.000Z'))
    await mockCounts(page, countIn('COMPLETED', { effectiveDate: '2026-12-31' }))
    await page.goto('/inventory-counts')
    await expect(page.getByTestId('inventory-count-overdue')).toHaveText('seit 8 Tagen ungebucht')
    await attach(page, testInfo, 'inventory-counts-list-overdue-de-1280')

    await mockCounts(page, countIn('POSTED', { effectiveDate: '2026-12-31' }))
    await page.goto('/inventory-counts')
    await expect(page.getByText('IV-2026-0001').first()).toBeVisible()
    await expect(page.getByTestId('inventory-count-overdue')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-counts-list-posted-not-overdue-de-1280')
  })
})

test.describe('Inventory counts (AUT-2130): location picker for a location-subtree count', () => {
  const stock = (countableStocks: number, children = 0) => ({ _count: { children, stocks: countableStocks + 2, countableStocks } })
  const TREE = [
    { id: 'lot', code: 'LOT', name: 'Vehicle Lot', type: 'warehouse', parent_id: null, ...stock(0) },
    { id: 'a02', code: 'WH-VIE-01-A02', name: 'Regal A, Fach 02', type: 'bin', parent_id: 'wh', ...stock(3) },
    { id: 'gen', code: 'WH-VIE-01-GEN', name: 'General Bin', type: 'bin', parent_id: 'wh', ...stock(0) },
    { id: 'tire', code: 'WH-TIRE-01', name: 'Tire Hotel', type: 'warehouse', parent_id: null, ...stock(0, 1) },
    { id: 'wh', code: 'WH-VIE-01', name: 'Main Showroom', type: 'warehouse', parent_id: null, ...stock(0, 3) },
    { id: 'a01', code: 'WH-VIE-01-A01', name: 'Regal A, Fach 01', type: 'bin', parent_id: 'wh', ...stock(12) },
  ]

  async function openPicker(page: Page, locations: unknown[]) {
    const mock = await mockCounts(page, null)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(locations) }),
    )
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(T.create.scope).click()
    await page.getByRole('option', { name: T.scope.LOCATION_SUBTREE, exact: true }).click()
    await dialog.locator('#inventory-count-root').click()
    return { mock, dialog }
  }

  test('happy path: options are sorted by code, nested below their warehouse, show positions, and an empty one is disabled', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const { mock, dialog } = await openPicker(page, TREE)

    const options = page.getByRole('option')
    await expect(options).toHaveCount(6)
    const texts = await options.allInnerTexts()
    expect(texts.map((text) => text.split('\n')[0]?.split(' — ')[0])).toEqual(['LOT', 'WH-TIRE-01', 'WH-VIE-01', 'WH-VIE-01-A01', 'WH-VIE-01-A02', 'WH-VIE-01-GEN'])
    await expect(options.nth(2)).toContainText(T.create.positions_other.replace('{{count}}', '15'))
    await expect(options.nth(3)).toContainText(T.create.positions_other.replace('{{count}}', '12'))
    await expect(options.nth(4)).toContainText(T.create.positions_other.replace('{{count}}', '3'))
    await expect(options.nth(0)).toContainText(T.create.noStock)
    await expect(options.nth(0)).toHaveAttribute('aria-disabled', 'true')
    await expect(options.nth(5)).toHaveAttribute('aria-disabled', 'true')
    await attach(page, testInfo, 'inventory-count-root-tree-de-1280')

    await options.nth(3).click()
    await dialog.getByRole('button', { name: T.create.submit }).click()
    await expect(page).toHaveURL(`/inventory-counts/${COUNT_ID}`)
    expect(mock.created[0]).toMatchObject({ scope: 'LOCATION_SUBTREE', rootLocationId: 'a01' })
    expect(flow.errors).toEqual([])
  })

  test('search narrows the list; an unknown term shows the empty state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openPicker(page, TREE)
    const search = page.getByPlaceholder(T.create.rootSearch)
    await search.fill('a02')
    await expect(page.getByRole('option')).toHaveCount(2)
    await expect(page.getByRole('option').last()).toContainText('WH-VIE-01-A02')
    await attach(page, testInfo, 'inventory-count-root-search-de-1280')

    await search.fill('zzz')
    await expect(page.getByText(T.create.rootEmpty)).toBeVisible()
    await attach(page, testInfo, 'inventory-count-root-empty-de-1280')
  })

  test('375 px: the picker has no horizontal overflow and 44 px rows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openPicker(page, TREE)
    await expect(page.getByRole('option')).toHaveCount(6)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    for (const box of await Promise.all((await page.getByRole('option').all()).map((option) => option.boundingBox()))) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    }
    await attach(page, testInfo, 'inventory-count-root-tree-de-375')
  })
})

test.describe('Inventory counts: Bezeichnung and Lagerplatz (AUT-2128)', () => {
  const NAMED = { description: 'Jahresinventur Regal A', rootLocationId: 'wh-1', rootLocationCode: 'WH-VIE-01' }

  test('creating with a Bezeichnung sends it trimmed; the detail and the count sheet show it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectFlowErrors(page)
    const mock = await mockCounts(page, null, { createdOverrides: { ...NAMED, scope: 'WAREHOUSE' } })
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(T.create.scope).click()
    await page.getByRole('option', { name: T.scope.WAREHOUSE, exact: true }).click()
    await dialog.getByLabel(T.create.warehouse).click()
    await page.getByRole('option', { name: /WH-1/ }).click()
    await dialog.getByLabel(T.create.designation).fill('  Jahresinventur Regal A ')
    await attach(page, testInfo, 'inventory-count-create-description-de-1280')
    await dialog.getByRole('button', { name: T.create.submit }).click()

    await expect(page).toHaveURL(`/inventory-counts/${COUNT_ID}`)
    expect(mock.created[0]).toMatchObject({ scope: 'WAREHOUSE', rootLocationId: 'wh-1', description: 'Jahresinventur Regal A' })
    await expect(page.getByTestId('inventory-count-description')).toHaveText('Jahresinventur Regal A')
    await expect(page.getByText(new RegExp(`${T.scope.WAREHOUSE} WH-VIE-01`))).toBeVisible()
    await attach(page, testInfo, 'inventory-count-detail-description-de-1280')

    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByTestId('inventory-count-print-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Jahresinventur Regal A')
    await attach(page, testInfo, 'inventory-count-print-description-de-1280')
    expect(errors.errors).toEqual([])
  })

  test('without a Bezeichnung nothing is sent and the detail shows no description line', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, null)
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    await page.getByRole('dialog').getByLabel(T.create.designation).fill('   ')
    await page.getByRole('dialog').getByRole('button', { name: T.create.submit }).click()

    await expect(page).toHaveURL(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await expect(page.getByText(new RegExp(`${T.scope.WAREHOUSE} · `))).toBeVisible()
    expect(Object.keys(mock.created[0] as object)).not.toContain('description')
    await expect(page.getByTestId('inventory-count-description')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-detail-no-description-de-1280')
  })

  test('error state: a refused creation keeps the dialog and the entered Bezeichnung', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, null)
    await page.route(`**/api/inventory-counts`, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) })
        : route.fallback(),
    )
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(T.create.designation).fill('Stichprobe Bremsen')
    await dialog.getByRole('button', { name: T.create.submit }).click()

    await expect(dialog.getByLabel(T.create.designation)).toHaveValue('Stichprobe Bremsen')
    await expect(page).toHaveURL(/\/inventory-counts$/)
    await attach(page, testInfo, 'inventory-count-create-error-de-1280')
  })

  for (const width of [1280, 375]) {
    test(`${width}px: the list shows Bezeichnung and the Lagerplatz code`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = collectFlowErrors(page)
      await mockCounts(page, countIn('DRAFT', { ...NAMED, scope: 'LOCATION_SUBTREE' }))
      await page.goto('/inventory-counts')

      const row = page.locator('[data-table-row="true"]').first()
      await expect(row).toContainText('Jahresinventur Regal A')
      await expect(row.getByTestId('inventory-count-root-location')).toHaveText('WH-VIE-01')
      if (width < 600) {
        expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        expect(await controlsShorterThan44(page.locator('#main-content')), 'controls under 44px').toEqual([])
      }
      await attach(page, testInfo, `inventory-counts-list-description-location-de-${width}`)
      expect(errors.errors).toEqual([])
    })
  }

  test('a SITE count without Lagerplatz shows no code in the list', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('DRAFT', { scope: 'SITE' }))
    await page.goto('/inventory-counts')
    await expect(page.locator('[data-table-row="true"]').first()).toBeVisible()
    await expect(page.getByTestId('inventory-count-root-location')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-counts-list-site-scope-de-1280')
  })
})

const DE_DAY = (iso: string) => iso.split('-').reverse().join('.')

test.describe('Inventory counts: Stichtag plausibility (AUT-2127)', () => {
  // The allowed range and the quick picks depend on today, so the clock is pinned.
  const TODAY = '2026-12-13'
  const today = () => TODAY

  async function openCreate(page: Page, width: number, day = TODAY) {
    await page.clock.setFixedTime(new Date(`${day}T10:00:00.000Z`))
    await page.setViewportSize({ width, height: 812 })
    await page.goto('/inventory-counts')
    await page.getByRole('button', { name: T.list.newCount }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue(DE_DAY(day))
    return dialog
  }

  test('a far-future Stichtag shows the error at the field, sends nothing and keeps the input', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const mock = await mockCounts(page, null)
    const dialog = await openCreate(page, 375)
    await dialog.getByLabel(T.create.scope).click()
    await page.getByRole('option', { name: T.scope.WAREHOUSE, exact: true }).click()
    await dialog.getByLabel(T.create.warehouse).click()
    await page.getByRole('option', { name: /WH-1/ }).click()
    await dialog.getByLabel(T.create.effectiveDate).fill('31122099')
    await expect(dialog.getByTestId('inventory-count-date-error')).toBeVisible()
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveAttribute('aria-invalid', 'true')
    await dialog.getByRole('button', { name: T.create.submit }).click()
    expect(mock.created).toHaveLength(0)
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue('31.12.2099')
    await expect(dialog.getByLabel(T.create.warehouse)).toContainText('WH-1')
    expect(await controlsShorterThan44(dialog.getByRole('button', { name: T.create.dateToday, exact: true }))).toEqual([])
    expect(await controlsShorterThan44(dialog.getByRole('button', { name: T.create.dateEndOfYear, exact: true }))).toEqual([])
    expect(errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-date-future-error-de-375')
  })

  test('a far-past Stichtag shows the error at the field', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCounts(page, null)
    const dialog = await openCreate(page, 1280)
    await dialog.getByLabel(T.create.effectiveDate).fill('01012019')
    await expect(dialog.getByTestId('inventory-count-date-error')).toBeVisible()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-date-past-error-de-1280')
  })

  test('quick picks set today and 31 December without an error', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCounts(page, null)
    const dialog = await openCreate(page, 375)
    await dialog.getByLabel(T.create.effectiveDate).fill('01012019')
    await dialog.getByRole('button', { name: T.create.dateToday, exact: true }).click()
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue(DE_DAY(today()))
    await expect(dialog.getByTestId('inventory-count-date-error')).toHaveCount(0)
    await dialog.getByRole('button', { name: T.create.dateEndOfYear, exact: true }).click()
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue('31.12.2026')
    await expect(dialog.getByTestId('inventory-count-date-error')).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-date-quick-picks-de-375')
  })

  test('in January the 31.12. pick is the last year end inside the range, not a disabled button', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCounts(page, null)
    const dialog = await openCreate(page, 375, '2027-01-08')
    const yearEnd = dialog.getByRole('button', { name: T.create.dateEndOfYear, exact: true })
    await expect(yearEnd).toBeEnabled()
    await yearEnd.click()
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue('31.12.2026')
    await expect(dialog.getByTestId('inventory-count-date-error')).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-date-year-end-january-de-375')
  })

  test('the default Stichtag (today) creates the count', async ({ page }) => {
    const errors = trackErrors(page)
    const mock = await mockCounts(page, null)
    const dialog = await openCreate(page, 1280)
    await dialog.getByRole('button', { name: T.create.submit }).click()
    await expect(page).toHaveURL(`/inventory-counts/${COUNT_ID}`)
    expect(mock.created[0]).toMatchObject({ scope: 'SITE', effectiveDate: today() })
    expect(errors).toEqual([])
  })

  test('a server rejection (clock difference) shows the range at the field, keeps the input and raises no toast', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 400, urlSuffix: '/api/inventory-counts' })
    const mock = await mockCounts(page, null, { rejectDate: { minDate: '2099-01-01', maxDate: '2099-02-01' } })
    const dialog = await openCreate(page, 375)
    await dialog.getByRole('button', { name: T.create.submit }).click()
    await expect.poll(() => mock.created.length).toBe(1)
    await expect(dialog.getByTestId('inventory-count-date-error')).toContainText('01.01.2099')
    await expect(dialog.getByTestId('inventory-count-date-error')).toContainText('01.02.2099')
    await expect(dialog.getByLabel(T.create.effectiveDate)).toHaveValue(DE_DAY(today()))
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-date-server-rejected-de-375')
  })
})

const FINISH = T.finish
const allCounted = (lines: MockCount['lines']) => lines.map((line) => ({ ...line, countedQty: '9', entries: ENTRIES }))

test.describe('Inventory counts: "Meine Zählung fertig" (AUT-2120)', () => {
  test('scenario 1: a web counter reports done without open lines and the progress shows no green "Fertig"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const counted = allCounted(countIn('COUNTING').lines)
    const mock = await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const ben = page.getByTestId('inventory-count-counter').filter({ hasText: 'Ben Berger' })
    await expect(ben).not.toContainText('Fertig')

    await page.getByRole('button', { name: T.actions.finish, exact: true }).click()

    await expect(ben).not.toContainText('Fertig')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/finish`)
    expect(flow.errors).toEqual([])
    await attach(page, testInfo, 'inventory-count-finish-progress-fertig-de-1280')
  })

  test('scenario 2: uncounted lines in the current view ask first; confirming reports done', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.finish, exact: true }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: FINISH.title })).toBeVisible()
    await expect(dialog.getByTestId('inventory-count-finish-uncounted')).toHaveText(FINISH.uncounted_one.replace('{{count}}', '1'))
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/finish`)
    await attach(page, testInfo, 'inventory-count-finish-uncounted-prompt-de-1280')

    await dialog.getByRole('button', { name: FINISH.confirm, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('inventory-count-counter').filter({ hasText: 'Ben Berger' })).not.toContainText('Fertig')
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/finish`)
  })

  test('scenario 2b: the prompt is on 375 px usable and "Zurück zum Zählen" changes nothing', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.finish, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('inventory-count-finish-uncounted')).toBeVisible()
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await attach(page, testInfo, 'inventory-count-finish-uncounted-prompt-de-375')

    await dialog.getByRole('button', { name: T.complete.back, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/finish`)
  })

  test('scenario 3: a filtered view without uncounted lines needs no prompt', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.filter, { exact: true }).click()
    await page.getByRole('option', { name: T.detail.filters.differences, exact: true }).click()
    await page.getByRole('button', { name: T.actions.finish, exact: true }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('inventory-count-counter').filter({ hasText: 'Ben Berger' })).not.toContainText('Fertig')
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/finish`)
    await attach(page, testInfo, 'inventory-count-finish-filtered-view-no-prompt-de-1280')
  })

  test('error state: a refused report shows an error and the counter stays open', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counted = allCounted(countIn('COUNTING').lines)
    await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2 }), { failFinish: true })
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.finish, exact: true }).click()

    await expect(page.getByText(T.errors.finishFailed).first()).toBeVisible()
    await expect(page.getByTestId('inventory-count-counter').filter({ hasText: 'Ben Berger' })).not.toContainText('Fertig')
    await attach(page, testInfo, 'inventory-count-finish-failed-de-1280')
  })

  test('scenario 4: completing names the counters who are not done yet', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counted = allCounted(countIn('COUNTING').lines)
    const mock = await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    const dialog = page.getByRole('dialog')
    const unfinished = dialog.getByTestId('inventory-count-complete-unfinished')
    await expect(unfinished).toContainText(T.complete.unfinished_one.replace('{{count}}', '1'))
    await expect(unfinished).toContainText('Ben Berger')
    await expect(unfinished).not.toContainText('Ana Admin')
    await expect(dialog.getByTestId('inventory-count-complete-uncounted')).toHaveCount(0)
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/complete`)
    await attach(page, testInfo, 'inventory-count-complete-unfinished-counters-de-1280')

    await dialog.getByRole('button', { name: T.complete.confirmAnyway, exact: true }).click()
    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    expect(mock.completeBodies).toEqual([null])
  })

  test('anti-criterion: when every counter is done, completing needs no prompt', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counted = allCounted(countIn('COUNTING').lines)
    await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2, finishedCounterIds: ['u1', 'u2'] }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()

    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-complete-all-done-no-prompt-de-1280')
  })

  test('role matrix: a role without stock.count sees no "Meine Zählung fertig" button', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    const mock = await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.finish, exact: true })).toHaveCount(0)
    expect(mock.calls.filter((call) => call.startsWith('POST'))).toEqual([])
    await attach(page, testInfo, 'inventory-count-finish-hidden-accounting-de-1280')
  })

  test('Cmd+K offers "Meine Zählung fertig" on the count detail', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counted = allCounted(countIn('COUNTING').lines)
    const mock = await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    const item = page.getByRole('option', { name: new RegExp(T.actions.finish) })
    await expect(item).toBeVisible()
    await attach(page, testInfo, 'inventory-count-finish-palette-de-1280')
    await item.click()
    await expect(page.getByTestId('inventory-count-counter').filter({ hasText: 'Ben Berger' })).not.toContainText('Fertig')
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/finish`)
  })

  test('AUT-2683 scenario 1: "Meine Zählung abgeben" is secondary and "Inventur abschließen" primary; handing in never changes the status', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counted = allCounted(countIn('COUNTING').lines)
    const mock = await mockCounts(page, countIn('COUNTING', { lines: counted, countedLineCount: 2 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const finish = page.getByRole('button', { name: 'Meine Zählung abgeben', exact: true })
    const complete = page.getByRole('button', { name: 'Inventur abschließen', exact: true })
    await expect(finish).toHaveClass(/bg-secondary/)
    await expect(complete).toHaveClass(/bg-primary/)
    await attach(page, testInfo, 'inventory-count-finish-secondary-complete-primary-de-1280')

    await finish.click()
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/finish`)
    expect(mock.calls).not.toContain(`POST /${COUNT_ID}/complete`)
    await expect(page.getByText(DE_STATUS.COUNTING, { exact: true })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-finish-status-unchanged-de-1280')
  })

  test('AUT-2683 scenario 2: "Inventur abschließen" with uncounted lines names "N von M ungezählt" at 375 px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const count = countIn('COUNTING')
    await mockCounts(page, count)
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByRole('button', { name: 'Inventur abschließen', exact: true }).click()
    await expect(page.getByTestId('inventory-count-complete-uncounted')).toHaveText(`1 von ${count.lines.length} ungezählt. Als 0 gezählt, wird der Bestand beim Buchen auf 0 gesetzt.`)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-count-complete-n-von-m-de-375')
  })

  test('AUT-2683 scenario 3: the same in EN', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.setViewportSize({ width: 1280, height: 800 })
    const count = countIn('COUNTING')
    await mockCounts(page, count)
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('button', { name: 'Submit my count', exact: true })).toHaveClass(/bg-secondary/)
    await expect(page.getByRole('button', { name: 'Complete stocktake', exact: true })).toHaveClass(/bg-primary/)
    await page.getByRole('button', { name: 'Complete stocktake', exact: true }).click()
    await expect(page.getByTestId('inventory-count-complete-uncounted')).toContainText(`1 of ${count.lines.length} uncounted`)
    await attach(page, testInfo, 'inventory-count-complete-n-of-m-en-1280')
  })

  test('AUT-2124: ACCOUNTING exports the count report as de-AT CSV with all lines (beyond page 1) and totals', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 375, height: 812 })
    const flow = collectFlowErrors(page)
    const base = countIn('POSTED')
    const bulk = Array.from({ length: 120 }, (_, index) =>
      createMockInventoryCountLine({ id: `bulk-${index}`, sku: `BULK-${index}`, itemName: `Bulk ${index}`, locationCode: `BIN-${String(index).padStart(3, '0')}`, countedQty: '9', entries: ENTRIES }),
    )
    const count = { ...base, lines: bulk, lineCount: 120, countedLineCount: 120 }
    await mockCounts(page, count)
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const button = page.getByRole('button', { name: T.actions.export, exact: true })
    await expect(button).toBeVisible()
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'inventory-count-export-button-de-375')
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    expect(download.suggestedFilename()).toBe(`inventur-${count.countNumber}-${count.effectiveDate.slice(0, 10)}.csv`)
    const bytes = await readFile((await download.path()) ?? '')
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const rows = bytes.toString('utf8').slice(1).split('\r\n').map((row) => row.split(';'))
    expect(rows[0]).toEqual([T.export.title])
    const head = Object.fromEntries(rows.filter((row) => row.length === 2))
    expect(head).toMatchObject({ [T.export.head.number]: count.countNumber, [T.export.head.company]: 'Musterwerkstatt GmbH', [T.export.head.site]: 'Zentrale' })
    expect(head[T.export.head.posted]).toContain('Cora Chefin')
    const columns = rows.findIndex((row) => row[0] === T.export.csv.location)
    expect(rows[columns]).toEqual(Object.values(T.export.csv))
    const lineRows = rows.slice(columns + 1, columns + 121)
    expect(lineRows[0].slice(1, 11)).toEqual(['BULK-0', 'Bulk 0', 'Stk.', '10', '9', '-1', '5,00', '45,00', '-5,00', T.detail.valueSource.AVG])
    expect(lineRows[0][13]).toBe('Ben Berger')
    expect(lineRows[119][1]).toBe('BULK-119')
    expect(head[T.export.summary.stockValue]).toBe('5400,00')
    expect(head[T.export.summary.shortage]).toBe('-600,00')
    expect(flow.errors).toEqual([])
  })

  test('AUT-3164: the protocol as PDF prints head, every line and the total stock value', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => {
      window.print = () => window.localStorage.setItem('e2e-printed', '1')
    })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('POSTED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await page.getByRole('button', { name: T.actions.protocolPdf, exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem('e2e-printed'))).toBe('1')
    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByTestId('inventory-count-protocol-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Musterwerkstatt GmbH')
    await expect(sheet).toContainText(T.export.summary.stockValue)
    await expect(page.getByTestId('inventory-count-print-sheet')).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-protocol-print-de-1280')
    expect(flow.errors).toEqual([])
  })

  test('AUT-2124: Cmd+K on the detail page offers the export', async ({ page }, testInfo) => {
    await setRole(page, 'ACCOUNTING')
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('POSTED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('button', { name: T.actions.export, exact: true })).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog').getByText(T.actions.export, { exact: true })).toBeVisible()
    await attach(page, testInfo, 'inventory-count-export-palette-de-1280')
  })

  test('AUT-2124: no export before completion or for a count without lines', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCounts(page, countIn('COUNTING'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-line').first()).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.export, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-export-hidden-counting-de-1280')

    await mockCounts(page, countIn('POSTED', { lines: [], lineCount: 0, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByTestId('inventory-count-empty')).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.export, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-export-hidden-empty-de-1280')
  })

  test('AUT-2124: ACCOUNTING sees the export (positive control)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await setRole(page, 'ACCOUNTING')
    await mockCounts(page, countIn('POSTED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toBeVisible()
    await expect(page.getByRole('button', { name: T.actions.export, exact: true })).toBeVisible()
  })

  test('AUT-2124: TECH (no stocktake read access) reaches no count detail and no export', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await setRole(page, 'TECH')
    await mockCounts(page, countIn('POSTED'))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await expect(page.getByText('Bürozugang eingeschränkt')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'IV-2026-0001' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: T.actions.export, exact: true })).toHaveCount(0)
    await attach(page, testInfo, 'inventory-count-export-forbidden-tech-de-1280')
  })

  test('AUT-3153: staging tote line shows workshop order link at 375px and navigates to the order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const flow = collectFlowErrors(page)
    const toteLine = createMockInventoryCountLine({
      id: 'tote-line-1',
      sku: 'FILTER-01',
      itemName: 'Oil Filter',
      locationId: 'tote-1',
      locationCode: 'VIE-TOTE-01',
      expectedQtySnapshot: '2',
      countedQty: null,
      stagingOrderId: 'wo-70',
      stagingOrderNumber: 'WO-2026-0070',
      hasStagedParts: true,
    })
    await mockCounts(page, countIn('COUNTING', { lines: [toteLine], lineCount: 1, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const orderNotice = page.getByTestId('inventory-count-staging-order')
    await expect(orderNotice).toBeVisible()
    await expect(orderNotice).toContainText(`${T.detail.stagingToteForOrderPrefix} WO-2026-0070`)
    const link = page.getByTestId('inventory-count-staging-order-link')
    await expect(link).toHaveAttribute('href', '/workshop/orders/wo-70')
    expect(await pageOverflow(page)).toBe(0)
    expect(await controlsShorterThan44(page.getByTestId('inventory-count-line').first())).toEqual([])
    await orderNotice.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'inventory-count-staging-tote-link-de-375')

    await link.click()
    await expect(page).toHaveURL(/\/workshop\/orders\/wo-70$/)
    expect(flow.errors).toEqual([])
  })

  test('AUT-3153: completing with "Als 0 zählen" names and skips uncounted staging totes with staged parts', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const flow = collectFlowErrors(page)
    const binLine = createMockInventoryCountLine({
      id: 'bin-line-1',
      sku: 'FILTER-01',
      locationCode: 'BIN-A1',
      expectedQtySnapshot: '5',
      countedQty: null,
    })
    const toteLine = createMockInventoryCountLine({
      id: 'tote-line-1',
      sku: 'BRAKE-02',
      itemName: 'Brake Pad',
      locationId: 'tote-1',
      locationCode: 'VIE-TOTE-01',
      expectedQtySnapshot: '2',
      countedQty: null,
      stagingOrderId: 'wo-70',
      stagingOrderNumber: 'WO-2026-0070',
      hasStagedParts: true,
    })
    const mock = await mockCounts(page, countIn('COUNTING', { lines: [binLine, toteLine], lineCount: 2, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await page.getByRole('button', { name: T.actions.complete, exact: true }).click()
    const dialog = page.getByRole('dialog')
    const skipped = dialog.getByTestId('inventory-count-complete-skipped-staged')
    await expect(skipped).toBeVisible()
    await expect(skipped).toContainText(T.complete.skippedStaged)
    await expect(skipped).toContainText('BRAKE-02 @ VIE-TOTE-01 (WO-2026-0070)')
    await expect(dialog.getByTestId('inventory-count-complete-uncounted')).toContainText('1 von 2 ungezählt')
    await attach(page, testInfo, 'inventory-count-complete-skips-staged-de-375')

    await dialog.getByRole('button', { name: T.complete.asZero, exact: true }).click()
    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible()
    expect(mock.completeBodies).toEqual([{ uncountedAsZero: true }])
    expect(mock.count.lines.find((l) => l.id === 'tote-line-1')?.countedQty).toBeNull()
    expect(mock.count.lines.find((l) => l.id === 'bin-line-1')?.countedQty).toBe('0')
    expect(flow.errors).toEqual([])
  })

  test('AUT-3153: posting below staged quantity in a tote is blocked and names the tote line', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const toteLine = createMockInventoryCountLine({
      id: 'tote-line-1',
      sku: 'FILTER-01',
      locationId: 'tote-1',
      locationCode: 'VIE-TOTE-01',
      expectedQtySnapshot: '2',
      countedQty: '0',
      onHandAtCount: '2',
      bookingDifference: '-2',
      stagingOrderId: 'wo-70',
      stagingOrderNumber: 'WO-2026-0070',
      hasStagedParts: true,
    })
    const mock = await mockCounts(page, countIn('COMPLETED', { lines: [toteLine], lineCount: 1, countedLineCount: 1 }), { blockPost: 'FILTER-01 @ VIE-TOTE-01' })
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    await page.getByRole('button', { name: T.actions.post, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: T.actions.post, exact: true }).click()

    const blocked = page.getByTestId('inventory-count-blocked')
    await expect(blocked).toBeVisible()
    await expect(blocked).toContainText(T.post.blocked)
    await expect(blocked).toContainText('FILTER-01 @ VIE-TOTE-01')
    expect(mock.count.status).toBe('COMPLETED')
    await attach(page, testInfo, 'inventory-count-post-blocked-staged-de-375')
  })
})

test.describe('AUT-3154: post dialog progress and abort recovery', () => {
  for (const width of [375, 1280]) {
    test(`${width}px: dialog shows posting progress while request is in flight and completes cleanly`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      const flow = collectFlowErrors(page)
      const mock = await mockCounts(page, countIn('COMPLETED'), {
        preview: { positionCount: 1, totalValue: '-5', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 },
      })
      let releasePost: (() => void) | undefined
      const postGate = new Promise<void>((resolve) => {
        releasePost = resolve
      })
      await page.route(`**/api/inventory-counts/${COUNT_ID}/post`, async (route) => {
        await postGate
        mock.count = countIn('POSTED', { postedAt: '2026-12-07T10:15:00.000Z', postedByName: 'Cora Chefin' })
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock.count) })
      })

      await page.goto(`/inventory-counts/${COUNT_ID}`)
      await page.getByRole('button', { name: T.actions.post, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('inventory-count-post-summary')).toBeVisible()

      await dialog.getByRole('button', { name: T.actions.post, exact: true }).click()
      await expect(dialog.getByTestId('inventory-count-post-progress')).toContainText(T.post.postingProgress)
      await expect(dialog.getByRole('button', { name: T.post.postingAction })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: DE_COMMON_ACTIONS.cancel, exact: true })).toBeDisabled()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await attach(page, testInfo, `inventory-count-post-progress-de-${width}`)

      releasePost?.()
      await expect(page.getByText('1 Korrektur gebucht.')).toBeVisible()
      await expect(page.getByTestId('inventory-count-history-posted')).toBeVisible()
      expect(flow.errors).toEqual([])
    })

    test(`${width}px: aborted post books nothing and tells the user what to do`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      const flow = collectFlowErrors(page)
      const mock = await mockCounts(page, countIn('COMPLETED'), {
        preview: { positionCount: 1, totalValue: '-5', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 },
      })
      await page.route(`**/api/inventory-counts/${COUNT_ID}/post`, (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'HTTP_500', message: 'Transaction timeout' }) }),
      )

      await page.goto(`/inventory-counts/${COUNT_ID}`)
      await page.getByRole('button', { name: T.actions.post, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('inventory-count-post-summary')).toBeVisible()

      await dialog.getByRole('button', { name: T.actions.post, exact: true }).click()
      const errorAlert = dialog.getByTestId('inventory-count-post-error')
      await expect(errorAlert).toBeVisible()
      await expect(errorAlert).toHaveText(T.errors.postFailed)
      await expect(dialog.getByRole('button', { name: T.actions.post, exact: true })).toBeEnabled()
      expect(mock.count.status).toBe('COMPLETED')
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await attach(page, testInfo, `inventory-count-post-abort-error-de-${width}`)
      expect(flow.errors.filter((e) => !e.startsWith('500'))).toEqual([])
    })

    test(`${width}px: lost connection while posting keeps page and dialog and says the status is unknown`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await page.clock.install()
      const flow = collectFlowErrors(page)
      await mockCounts(page, countIn('COMPLETED'), {
        preview: { positionCount: 1, totalValue: '-5', effectiveDate: '2026-12-05', movementsSinceEffectiveDate: 0 },
      })
      let offline = false
      let abortedReads = 0
      await page.route(new RegExp(`/api/inventory-counts/${COUNT_ID}(/post)?$`), (route) => {
        const isPost = route.request().url().endsWith('/post')
        if (!offline && !isPost) return route.fallback()
        if (!isPost) abortedReads += 1
        return route.abort()
      })

      await page.goto(`/inventory-counts/${COUNT_ID}`)
      const postButton = page.getByRole('button', { name: T.actions.post, exact: true })
      await expect(postButton).toBeVisible()

      // A background refetch of the stale count fails (first try and retry): the loaded page stays.
      offline = true
      await page.clock.fastForward('01:00')
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      await expect.poll(() => abortedReads).toBeGreaterThanOrEqual(2)

      await postButton.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('inventory-count-post-summary')).toBeVisible()
      const readsBeforePost = abortedReads
      await dialog.getByRole('button', { name: T.actions.post, exact: true }).click()

      await expect(dialog.getByTestId('inventory-count-post-error')).toHaveText(T.errors.postOutcomeUnknown)
      expect(abortedReads).toBeGreaterThan(readsBeforePost)
      await expect(page.getByText(T.detail.notFound)).toHaveCount(0)
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await attach(page, testInfo, `inventory-count-post-unknown-outcome-de-${width}`)
      expect(flow.errors).toEqual([])
    })
  }
})

test.describe('Inventory counts: EAN & OEM scan search (AUT-3157)', () => {
  test('scan of exact EAN + Enter focuses quantity field and completes count via keyboard only (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const flow = collectFlowErrors(page)
    const lines = [
      createMockInventoryCountLine({ id: 'count-line-1', sku: 'FILTER-01', itemName: 'Oil Filter', ean: '4009026000001', oemNormalized: ['1K0698451'], locationCode: 'BIN-A1' }),
      createMockInventoryCountLine({ id: 'count-line-2', sku: 'OF-1007-MAH', itemName: 'Ölfilter Mahle', ean: '4009026100071', oemNormalized: ['04E115561T', 'HU7008Z'], locationCode: 'BIN-B2' }),
    ]
    const mock = await mockCounts(page, countIn('COUNTING', { lines, lineCount: 2 }))
    await page.route(/\/api\/inventory(\?.*)?$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 5, pageCount: 1 } }) }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const search = page.getByLabel(T.detail.searchPlaceholder)
    // Partial EAN must not match ("Eine EAN trifft nur exakt").
    await search.fill('4009026')
    await expect(page.getByText(T.detail.noMatches)).toBeVisible()

    // Full EAN scan + Enter focuses the quantity field of the matching line.
    await search.fill('4009026100071')
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await search.press('Enter')
    const quantity = page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'OF-1007-MAH').replace('{{location}}', 'BIN-B2'))
    await expect(quantity).toBeFocused()
    await attach(page, testInfo, 'inventory-count-ean-scan-de-375')

    await page.keyboard.type('5')
    await page.keyboard.press('Enter')
    await expect(page.getByText('OF-1007-MAH @ BIN-B2: 5 erfasst')).toBeVisible()
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')
    await expect.poll(() => mock.calls).toContain(`POST /${COUNT_ID}/lines/count-line-2/entries`)
    expect(await pageOverflow(page), 'page overflows at 375px').toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(page.locator('main'))).toEqual([])
    expect(flow.errors).toEqual([])
  })

  test('OEM numbers match with and without separators and Enter focuses quantity', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const flow = collectFlowErrors(page)
    const lines = [
      createMockInventoryCountLine({ id: 'count-line-1', sku: 'FILTER-01', itemName: 'Oil Filter', ean: '4009026000001', oemNormalized: ['1K0698451'], locationCode: 'BIN-A1' }),
      createMockInventoryCountLine({ id: 'count-line-2', sku: 'OF-1007-MAH', itemName: 'Ölfilter Mahle', ean: '4009026100071', oemNormalized: ['04E115561T'], locationCode: 'BIN-B2' }),
    ]
    await mockCounts(page, countIn('COUNTING', { lines, lineCount: 2 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('04E-115-561-T')
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await expect(page.getByTestId('inventory-count-line')).toContainText('OF-1007-MAH')

    await search.fill('04e115561t')
    await expect(page.getByTestId('inventory-count-line')).toHaveCount(1)
    await search.press('Enter')
    await expect(page.getByLabel(T.detail.countedAria.replace('{{sku}}', 'OF-1007-MAH').replace('{{location}}', 'BIN-B2'))).toBeFocused()
    await attach(page, testInfo, 'inventory-count-oem-scan-de-1280')
    expect(flow.errors).toEqual([])
  })

  test('known catalog item not in this stocktake is offered with "Nicht in dieser Inventur. Nachtragen?" (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const flow = collectFlowErrors(page)
    await mockCounts(page, countIn('COUNTING'))
    await page.route(/\/api\/inventory(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [createMockInventoryItem({ id: 'item-missing', sku: 'AIR-999', name: 'Luftfilter Mann', ean: '4009026999999' })],
          meta: { total: 1, page: 1, limit: 5, pageCount: 1 },
        }),
      }),
    )
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const search = page.getByLabel(T.detail.searchPlaceholder)
    await search.fill('4009026999999')

    const prompt = page.getByTestId('inventory-count-not-in-count')
    await expect(prompt).toBeVisible()
    await expect(prompt).toContainText(T.detail.notInCount)
    await expect(prompt).toContainText('AIR-999')
    await expect(prompt).toContainText('Luftfilter Mann')
    expect(await pageOverflow(page), 'page overflows at 375px').toBeLessThanOrEqual(0)
    expect(await controlsShorterThan44(prompt)).toEqual([])
    // The attachment is viewport-only: bring the prompt on screen first.
    await prompt.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(prompt.getByRole('button')).toBeInViewport({ ratio: 1 })
    await attach(page, testInfo, 'inventory-count-not-in-count-de-375')

    await prompt.getByRole('button').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('inventory-count-add-item')).toContainText('AIR-999')
    expect(flow.errors).toEqual([])
  })
})

test.describe('Inventory counts: paper count timestamp (AUT-3156)', () => {
  test('AUT-3156: setting counted-at once applies to following entries, shows diff 0, movement notice, and trail times (1280px)', async ({ page }, testInfo) => {
    const flow = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const openedAt = new Date(Date.now() - 4 * 3_600_000).toISOString()
    const countedDate = new Date(Date.now() - 2 * 3_600_000)
    countedDate.setSeconds(0, 0)
    const pad = (n: number) => String(n).padStart(2, '0')
    const localInput = `${countedDate.getFullYear()}-${pad(countedDate.getMonth() + 1)}-${pad(countedDate.getDate())}T${pad(countedDate.getHours())}:${pad(countedDate.getMinutes())}`
    const expectedIso = new Date(localInput).toISOString()
    const entryCreatedAt = new Date(Date.now() - 60_000).toISOString()

    const line1 = createMockInventoryCountLine({
      id: 'count-line-1',
      sku: 'FILTER-01',
      itemName: 'Oil Filter',
      locationCode: 'BIN-A1',
      expectedQtySnapshot: '48',
    })
    const line2 = createMockInventoryCountLine({
      id: 'count-line-2',
      sku: 'BRAKE-02',
      itemName: 'Brake Pad',
      locationCode: 'BIN-B2',
      expectedQtySnapshot: '10',
    })
    let current = countIn('OPEN', {
      openedAt,
      lines: [line1, line2],
      lineCount: 2,
      countedLineCount: 0,
    })
    const postedBodies: Array<{ lineId: string; quantity: number; countedAt?: string }> = []

    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'wh-1', code: 'WH-1', name: 'Hauptlager', type: 'warehouse' }]) }),
    )
    await page.route(/\/api\/inventory-counts(\/.*)?(\?.*)?$/, async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname.replace('/api/inventory-counts', '')
      if (request.method() === 'GET' && path === `/${COUNT_ID}`) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
      }
      if (request.method() === 'POST' && path.startsWith(`/${COUNT_ID}/lines/`)) {
        const lineId = path.split('/')[3]
        const body = request.postDataJSON() as { quantity: number; countedAt?: string }
        postedBodies.push({ lineId, ...body })
        const qty = String(body.quantity)
        current = countIn('COUNTING', {
          openedAt,
          lines: current.lines.map((l) =>
            l.id === lineId
              ? {
                  ...l,
                  countedQty: qty,
                  onHandAtCount: l.expectedQtySnapshot,
                  bookingDifference: '0',
                  movedBetweenCountAndEntry: l.id === 'count-line-1' ? '-1' : null,
                  entries: [
                    {
                      id: `e-${lineId}`,
                      quantity: qty,
                      countedAt: body.countedAt ?? entryCreatedAt,
                      createdAt: entryCreatedAt,
                      countedByUserId: 'u1',
                      countedByUserName: 'Ana Admin',
                      installationId: null,
                      assumedZero: false,
                      ledgerSeqAtCount: '10',
                    },
                  ],
                }
              : l,
          ),
          countedLineCount: postedBodies.length,
        })
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) })
    })

    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const countedAtField = page.getByTestId('inventory-count-counted-at')
    await expect(countedAtField).toBeVisible()
    await countedAtField.fill(localInput)

    const lines = page.getByTestId('inventory-count-line')
    await lines.nth(0).locator('input[data-count-quantity]').fill('48')
    await lines.nth(0).getByRole('button', { name: T.detail.enter, exact: true }).click()

    await expect(lines.nth(0).getByTestId('inventory-count-difference')).toHaveText('0')
    await expect(lines.nth(0).getByTestId('inventory-count-on-hand')).toHaveText('48')
    await expect(lines.nth(0).getByTestId('inventory-count-moved-between')).toContainText('-1')

    // Second line uses the same session counted-at without re-entering it.
    await lines.nth(1).locator('input[data-count-quantity]').fill('10')
    await lines.nth(1).getByRole('button', { name: T.detail.enter, exact: true }).click()
    await expect(lines.nth(1).getByTestId('inventory-count-difference')).toHaveText('0')

    expect(postedBodies).toEqual([
      { lineId: 'count-line-1', quantity: 48, countedAt: expectedIso, clientEntryId: expect.any(String) },
      { lineId: 'count-line-2', quantity: 10, countedAt: expectedIso, clientEntryId: expect.any(String) },
    ])

    await lines.nth(0).getByRole('button', { name: /Zählverlauf/ }).click()
    await expect(lines.nth(0).getByTestId('inventory-count-entry-counted-at')).toContainText('Gezählt:')
    await expect(lines.nth(0).getByTestId('inventory-count-entry-created-at')).toContainText('Erfasst:')
    await attach(page, testInfo, 'inventory-count-paper-time-de-1280')
    expect(flow).toEqual([])
  })

  test('AUT-3156: paper count timestamp control is usable at 375px with 44px touch targets', async ({ page }, testInfo) => {
    const flow = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const openedAt = new Date(Date.now() - 4 * 3_600_000).toISOString()
    await mockCounts(page, countIn('OPEN', { openedAt }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)

    const countedAtField = page.getByTestId('inventory-count-counted-at')
    await expect(countedAtField).toBeVisible()
    const d = new Date(Date.now() - 3_600_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    await countedAtField.fill(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`)
    const resetBtn = page.getByTestId('inventory-count-counted-at-reset')
    await expect(resetBtn).toBeVisible()

    expect(await controlsShorterThan44(countedAtField.locator('..'))).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(2)
    await countedAtField.locator('../..').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await attach(page, testInfo, 'inventory-count-paper-time-de-375')
    expect(flow).toEqual([])
  })

  test('AUT-3156: rejects future counted-at with error message in UI and API', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const openedAt = new Date(Date.now() - 4 * 3_600_000).toISOString()
    const current = countIn('OPEN', { openedAt })

    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'wh-1', code: 'WH-1', name: 'Hauptlager', type: 'warehouse' }]) }),
    )
    await page.route(/\/api\/inventory-counts(\/.*)?(\?.*)?$/, async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname.replace('/api/inventory-counts', '')
      if (request.method() === 'GET' && path === `/${COUNT_ID}`) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
      }
      if (request.method() === 'POST' && path.startsWith(`/${COUNT_ID}/lines/`)) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE', message: 'countedAt must not be in the future.' }),
        })
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) })
    })

    await page.goto(`/inventory-counts/${COUNT_ID}`)
    const future = new Date(Date.now() + 86_400_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    await page.getByTestId('inventory-count-counted-at').fill(
      `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`,
    )
    await expect(page.getByTestId('inventory-count-counted-at-error')).toBeVisible()

    const firstLine = page.getByTestId('inventory-count-line').first()
    await firstLine.locator('input[data-count-quantity]').fill('10')
    await firstLine.getByRole('button', { name: T.detail.enter, exact: true }).click()
    await expect(page.getByText('Der Zählzeitpunkt muss zwischen dem Öffnen der Inventur und jetzt liegen.')).toBeVisible()
    await attach(page, testInfo, 'inventory-count-counted-at-error-de-1280')
  })
})

test.describe('Inventory counts: scan into the quantity field (AUT-3158)', () => {
  // A blind count, so the screenshots also show that the confirmation names no expected quantity.
  const lines = () => [
    createMockInventoryCountLine({ id: 'count-line-1', sku: '0986494123', itemName: 'Brake Pad Set', locationCode: 'WH-VIE-01-A01', expectedQtySnapshot: null }),
    createMockInventoryCountLine({ id: 'count-line-2', sku: '12345', itemName: 'Oil Filter', locationCode: 'BIN-B2', expectedQtySnapshot: null }),
  ]
  const quantityOf = (page: Page, sku: string, location: string) =>
    page.getByLabel(T.detail.countedAria.replace('{{sku}}', sku).replace('{{location}}', location))
  const message = (text: string, sku: string) => text.replace('{{sku}}', sku)
  /** A handheld scanner: the code at 4 ms per character, then Enter. */
  const scan = async (page: Page, code: string) => {
    await page.keyboard.type(code, { delay: 4 })
    await page.keyboard.press('Enter')
  }

  async function openAndScanFirst(page: Page) {
    await page.setViewportSize({ width: 375, height: 812 })
    const mock = await mockCounts(page, countIn('COUNTING', { blindCount: true, lines: lines(), lineCount: 2, countedLineCount: 0 }))
    await page.goto(`/inventory-counts/${COUNT_ID}`)
    await page.getByLabel(T.detail.searchPlaceholder).focus()
    await scan(page, '0986494123')
    await expect(quantityOf(page, '0986494123', 'WH-VIE-01-A01')).toBeFocused()
    return mock
  }

  test('two scans in a row save no quantity and name the open position (375px)', async ({ page }, testInfo) => {
    const flow = collectFlowErrors(page)
    const mock = await openAndScanFirst(page)

    await scan(page, '12345')

    await expect(page.getByText(message(T.detail.scanQuantityMissing, '0986494123'))).toBeVisible()
    await expect(quantityOf(page, '12345', 'BIN-B2')).toBeFocused()
    await expect(quantityOf(page, '12345', 'BIN-B2')).toHaveValue('')
    expect(mock.calls.filter((call) => call.startsWith('POST'))).toEqual([])
    expect(await pageOverflow(page), 'page overflows at 375px').toBeLessThanOrEqual(0)
    await attach(page, testInfo, 'inventory-count-second-scan-de-375')
    expect(flow.errors).toEqual([])
  })

  test('a conspicuous quantity keeps the focus until it is entered again (375px)', async ({ page }, testInfo) => {
    const flow = collectFlowErrors(page)
    const mock = await openAndScanFirst(page)
    await scan(page, '12345')
    const quantity = quantityOf(page, '12345', 'BIN-B2')
    await expect(quantity).toBeFocused()

    await page.keyboard.type('25', { delay: 80 })
    await page.keyboard.press('Enter')

    await expect(page.getByText(message(T.detail.confirmImplausible, '12345'))).toBeVisible()
    await expect(quantity).toBeFocused()
    await scan(page, '0986494123')
    await expect(page.getByText(message(T.detail.scanUnconfirmed, '12345'))).toBeVisible()
    await expect(quantity).toBeFocused()
    await expect(quantity).toHaveValue('')
    await attach(page, testInfo, 'inventory-count-confirm-quantity-de-375')

    await page.keyboard.type('25', { delay: 80 })
    await page.keyboard.press('Enter')
    await expect(page.getByLabel(T.detail.searchPlaceholder)).toBeFocused()
    await expect.poll(() => mock.calls.filter((call) => call.startsWith('POST'))).toHaveLength(2)
    expect(flow.errors).toEqual([])
  })
})
