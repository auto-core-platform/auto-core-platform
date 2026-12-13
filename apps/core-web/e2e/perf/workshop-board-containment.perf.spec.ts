import { test, expect } from '@playwright/test'
import { DE_WORKSHOP } from '../helpers/de-workshop'
import { AutoCorePage } from '../pom/AutoCorePage'
import { createMockEmployee } from '../utils/mock-factories'
import { TouchGestureClient } from '../utils/touch-gestures'

/**
 * AUT-2268 measurement harness (advisory, `npm run test:perf`; not part of test:e2e).
 * Same long-press touch drag as "AUT-1035: Workshop board touch drag-and-drop" on a heavy board
 * (10 columns, 120 cards, 60 touch moves), with and without `content-visibility: auto`.
 * Result: containment was not better, so the CSS is not shipped (ADR-0046).
 */
const MECHANIC_COUNT = 10
const ORDER_COUNT = 120
const MOVE_STEPS = 60
const RUNS = 3

const columnRootSelector = ['unassigned', ...Array.from({ length: MECHANIC_COUNT }, (_, i) => `m${i}`)]
  .map((id) => `[data-testid="board-column-${id}"]`)
  .join(', ')
const CONTAINMENT_CSS = `${columnRootSelector} { content-visibility: auto; contain-intrinsic-size: auto 288px auto 1200px; }`

const VARIANTS = [
  { name: 'baseline', css: null },
  { name: 'containment', css: CONTAINMENT_CSS },
] as const

function createOrder(index: number, mechanicId: string | null) {
  return {
    id: `o-${index}`,
    orderNumber: `WO-${1000 + index}`,
    status: 'INTAKE',
    customer: { id: `c${index}`, type: 'PRIVATE', firstName: 'A', lastName: `B${index}`, companyName: null },
    vehicle: { id: `v${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `P-${index}` },
    mechanicId,
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'READY',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

test.describe('AUT-2268: workshop board drag performance', () => {
  for (const variant of VARIANTS) {
    for (let run = 1; run <= RUNS; run += 1) {
      test(`WHEN the touch drag runs on the ${variant.name} board (run ${run}) THEN INP proxy and frame timing are recorded`, async ({ browser }, testInfo) => {
        const context = await browser.newContext({ hasTouch: true, viewport: { width: 1024, height: 768 } })
        const page = await context.newPage()
        const mechanics = Array.from({ length: MECHANIC_COUNT }, (_, i) =>
          createMockEmployee({ id: `m${i}`, name: `Mech ${i}`, role: 'MECHANIC', isActive: true, sortOrder: i }),
        )
        const orders = Array.from({ length: ORDER_COUNT }, (_, i) =>
          createOrder(i, i < MECHANIC_COUNT ? null : `m${i % MECHANIC_COUNT}`),
        )
        const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (r) => r.fulfill(json({ mechanics, bays: [] })))
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (r) => r.fulfill(json({ data: orders })))
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (r) => r.fulfill(json({})))
        await page.addInitScript(() => {
          window.localStorage.setItem('acp:sidebar-collapsed', 'true')
          window.localStorage.removeItem('workshop-board-view-mode')
        })
        await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
        if (variant.css) await page.addStyleTag({ content: variant.css })

        const card = page.getByTestId('board-column-unassigned').getByTestId('workshop-order-card-o-0')
        await expect(card).toBeVisible()
        const box = (await card.boundingBox())!
        const start = { x: box.x + box.width / 3, y: box.y + box.height / 2 }
        await page.evaluate(() => {
          const w = window as unknown as { __frames: number[]; __events: number[]; __longTask: number }
          w.__frames = []
          w.__events = []
          w.__longTask = 0
          let last = performance.now()
          const tick = (t: number) => {
            w.__frames.push(t - last)
            last = t
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
          new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__events.push(e.duration))).observe({
            type: 'event',
            durationThreshold: 16,
          } as PerformanceObserverInit)
          new PerformanceObserver((list) => list.getEntries().forEach((e) => (w.__longTask += e.duration))).observe({
            type: 'longtask',
          })
        })

        const touch = await TouchGestureClient.create(page)
        try {
          await touch.start(start)
          await expect(card).toHaveClass(/invisible/, { timeout: 2000 })
          await page.evaluate(() => {
            ;(window as unknown as { __frames: number[] }).__frames.length = 0
          })
          await touch.move(start, { x: start.x + 600, y: start.y + 250 }, MOVE_STEPS)
          await touch.end()
        } finally {
          await touch.dispose()
        }
        await page.waitForTimeout(300)

        const result = await page.evaluate(() => {
          const w = window as unknown as { __frames: number[]; __events: number[]; __longTask: number }
          const frames = [...w.__frames].sort((a, b) => a - b)
          const events = [...w.__events].sort((a, b) => b - a)
          return {
            frames: frames.length,
            medianFrameMs: frames[Math.floor(frames.length / 2)],
            p95FrameMs: frames[Math.floor(frames.length * 0.95)],
            worstFrameMs: frames[frames.length - 1],
            slowestEventMs: events[0] ?? 0,
            longTaskTotalMs: Math.round(w.__longTask),
          }
        })
        expect(result.frames).toBeGreaterThan(0)
        await testInfo.attach(`aut-2268-${variant.name}-run-${run}`, {
          body: JSON.stringify(result, null, 2),
          contentType: 'application/json',
        })
        await context.close()
      })
    }
  }
})
