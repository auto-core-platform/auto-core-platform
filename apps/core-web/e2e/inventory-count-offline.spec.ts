import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryCount, createMockInventoryCountLine } from './utils/mock-factories'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/**
 * AUT-3167: counting without network. Quantities stay on the device, are visible, and arrive once after the reconnect.
 */
const COUNT_ID = 'count-1'
const T = deInventory.inventoryCounts
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type EntryBody = { quantity: number; clientEntryId: string; countedAt?: string }

/** Route mocks answer even when the context is offline, so "offline" aborts the mocked calls like a dropped connection. */
async function mockCount(page: Page) {
  const server = {
    offline: false,
    /** The server writes the entry but the answer never arrives. */
    loseAnswers: false,
    refuse: false,
    requests: [] as EntryBody[],
    entries: new Map<string, EntryBody & { lineId: string }>(),
    count: createMockInventoryCount({
      id: COUNT_ID,
      status: 'COUNTING',
      lines: [
        createMockInventoryCountLine(),
        createMockInventoryCountLine({ id: 'count-line-2', sku: 'BRAKE-02', itemName: 'Brake Pad', locationCode: 'BIN-B2' }),
      ],
      lineCount: 2,
    }),
  }
  const current = () => ({
    ...server.count,
    lines: server.count.lines.map((line) => {
      const written = [...server.entries.values()].filter((entry) => entry.lineId === line.id)
      return { ...line, countedQty: written.length ? String(written[written.length - 1].quantity) : null }
    }),
  })
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(/\/api\/inventory-counts\/count-1(\/.*)?$/, (route) => {
    const request = route.request()
    const entry = /\/lines\/([^/]+)\/entries$/.exec(new URL(request.url()).pathname)
    if (server.offline) return route.abort('internetdisconnected')
    if (!entry) return route.fulfill(json(current()))
    const body = request.postDataJSON() as EntryBody
    server.requests.push(body)
    if (server.refuse) return route.fulfill(json({ code: 'INVENTORY_COUNT_INVALID_STATE' }, 409))
    if (!server.entries.has(body.clientEntryId)) server.entries.set(body.clientEntryId, { ...body, lineId: entry[1] })
    if (server.loseAnswers) return route.abort('internetdisconnected')
    return route.fulfill(json(current(), 201))
  })
  return server
}

type Server = Awaited<ReturnType<typeof mockCount>>

/** Console and page errors of the flow; only the load failure of the intentionally dropped or refused request is expected. */
function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(message.text())) problems.push(message.text())
  })
  return problems
}

async function openCount(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  const server = await mockCount(page)
  const problems = collectProblems(page)
  await new AutoCorePage(page, 'Admin').navigate(`/inventory-counts/${COUNT_ID}`)
  await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
  return { server, problems }
}

async function goOffline(page: Page, server: Server) {
  server.offline = true
  await page.context().setOffline(true)
}

async function goOnline(page: Page, server: Server) {
  server.offline = false
  await page.context().setOffline(false)
}

const field = (page: Page, line: number) => page.getByTestId('inventory-count-line').nth(line).locator('input[data-count-quantity]')

async function enter(page: Page, line: number, quantity: string) {
  await field(page, line).fill(quantity)
  await field(page, line).press('Enter')
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await page.getByTestId('inventory-count-queue').scrollIntoViewIfNeeded()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test('WHEN two quantities are entered without network THEN both wait visibly and arrive once after the reconnect', async ({ page }, testInfo) => {
  const { server, problems } = await openCount(page)
  await goOffline(page, server)
  await enter(page, 0, '4')
  await enter(page, 1, '7')

  const notice = page.getByTestId('inventory-count-queue')
  await expect(notice).toContainText(`${T.queue.offline} · 2 Mengen warten`)
  await expect(notice.getByTestId('inventory-count-queue-item')).toHaveCount(2)
  await expect(page.getByTestId('inventory-count-queued-line')).toHaveCount(2)
  await expect(field(page, 1)).toHaveValue('')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  expect(await controlsShorterThan44(notice)).toEqual([])
  await attach(page, testInfo, 'inventory-count-offline-waiting-de-390')

  await goOnline(page, server)
  await expect(notice).toBeHidden()
  expect([...server.entries.values()].map((entry) => [entry.lineId, entry.quantity])).toEqual([
    ['count-line-1', 4],
    ['count-line-2', 7],
  ])
  for (const entry of server.entries.values()) expect(entry.countedAt).toBeTruthy()
  await testInfo.attach('inventory-count-offline-sent-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(problems).toEqual([])
})

test('WHEN the page is reloaded with waiting quantities THEN they are still there and get sent', async ({ page }, testInfo) => {
  const { server } = await openCount(page)
  // Only the entry calls fail, so the page itself can reload.
  await page.route(/\/entries$/, (route) => route.abort('internetdisconnected'))
  await enter(page, 0, '4')
  await expect(page.getByTestId('inventory-count-queue-item')).toHaveCount(1)

  await page.reload()
  await expect(page.getByTestId('inventory-count-queue-item')).toContainText('FILTER-01 @ BIN-A1')
  await attach(page, testInfo, 'inventory-count-offline-after-reload-de-390')

  await page.unroute(/\/entries$/)
  await page.reload()
  await expect.poll(() => server.entries.size).toBe(1)
  await expect(page.getByTestId('inventory-count-queue')).toBeHidden()
})

test('WHEN the answer to a send is lost THEN the resend writes no second entry', async ({ page }, testInfo) => {
  const { server } = await openCount(page)
  server.loseAnswers = true
  await enter(page, 0, '4')
  await expect(page.getByTestId('inventory-count-queue-item')).toHaveCount(1)

  server.loseAnswers = false
  await page.reload()

  await expect(page.getByTestId('inventory-count-line')).toHaveCount(2)
  await expect(page.getByTestId('inventory-count-queue')).toBeHidden()
  await expect.poll(() => server.requests.length).toBeGreaterThan(1)
  expect(new Set(server.requests.map((request) => request.clientEntryId)).size).toBe(1)
  expect(server.entries.size).toBe(1)
  await testInfo.attach('inventory-count-offline-resent-once-de-390', { body: await page.getByTestId('inventory-count-line').first().screenshot(), contentType: 'image/png' })
})

test('WHEN the server refuses a waiting quantity THEN it stays visible as not saved until discarded', async ({ page }, testInfo) => {
  const { server, problems } = await openCount(page)
  await goOffline(page, server)
  await enter(page, 0, '4')
  await expect(page.getByTestId('inventory-count-queue-item')).toHaveCount(1)

  server.refuse = true
  await goOnline(page, server)
  const notice = page.getByTestId('inventory-count-queue')
  await expect(notice).toContainText('1 nicht gespeichert')
  const discard = notice.getByRole('button', { name: T.queue.discard, exact: true })
  expect(await controlsShorterThan44(notice)).toEqual([])
  await attach(page, testInfo, 'inventory-count-offline-not-saved-de-390')

  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('option', { name: `${T.queue.discard}: FILTER-01 @ BIN-A1` })).toBeVisible()
  await testInfo.attach('inventory-count-offline-discard-palette-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')

  await discard.click()
  await expect(notice).toBeHidden()
  expect(server.entries.size).toBe(0)
  expect(problems).toEqual([])
})

test('WHEN the UI language is English THEN the offline notice is English', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  const { server } = await openCount(page)
  await goOffline(page, server)
  await enter(page, 0, '4')

  await expect(page.getByTestId('inventory-count-queue')).toContainText(`${enInventory.inventoryCounts.queue.offline} · 1 quantity waiting`)
  await attach(page, testInfo, 'inventory-count-offline-waiting-en-390')
})
