import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2502: the job card PDF action has one name in the list and in the detail ("Werkstattkarte (PDF)" / "Job card (PDF)"),
 * stays a download and gives visible feedback (loading state, success toast, error toast, one request per double click).
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-job-card'
const ORDER_NO = 'WO-2026-0071'
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]
const LABELS = {
  de: { name: 'Werkstattkarte (PDF)', generating: 'Werkstattkarte (PDF) wird erstellt…', done: 'Werkstattkarte (PDF) heruntergeladen', failed: 'PDF konnte nicht erstellt werden' },
  en: { name: 'Job card (PDF)', generating: 'Creating job card (PDF)…', done: 'Job card (PDF) downloaded', failed: 'Failed to generate PDF' },
} as const
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n')

async function mockOrder(page: Page, lang: 'de' | 'en') {
  await page.addInitScript((l) => window.localStorage.setItem('acp:ui-language', l), lang)
  const empty = { data: [] }
  for (const [matcher, body] of [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', empty],
    ['/api/purchase-orders/capped-count', { count: 0, isCapped: false }],
    ['/api/vehicles/pickerl-due', empty],
    ['/api/vehicle-stock/gewaehrleistung-due', empty],
  ] as Array<[string, unknown]>) {
    await page.route(AutoCorePage.apiRouteMatcher(matcher), (route) => route.fulfill({ status: 200, json: body }))
  }
  for (const matcher of [
    /\/api\/workshop-orders\/inspection-device-sources/,
    /\/api\/workshop\/orders\/[^/]+\/mechanic-findings/,
    /\/api\/finance\/settings/,
    /\/api\/vehicles\/[^/]+\/inspection-records/,
    /\/api\/tyre-sets\/by-vehicle\//,
    /\/api\/saved-views/,
    /\/api\/vehicles\/[^/]+(\?.*)?$/,
    /\/api\/vehicles\/[^/]+\/notices/,
    /\/api\/workshop\/orders\/[^/]+\/communications/,
    /\/api\/workshop-orders\/[^/]+\/(tyre-measurements|measurements)/,
  ]) {
    await page.route(matcher, (route) => route.fulfill({ status: 200, json: { data: [] } }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NO, status: 'IN_PROGRESS' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order }),
  )
}

/** Stubs POST (generate) and GET (download) of the job card PDF; returns the request counters. */
async function mockPdf(page: Page, options: { fail?: boolean; delayMs?: number } = {}) {
  const calls = { post: 0, get: 0 }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/pdf`), async (route) => {
    if (route.request().method() === 'POST') {
      calls.post += 1
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
      if (options.fail) return route.fulfill({ status: 500, json: { message: 'boom' } })
      return route.fulfill({ status: 201, json: { success: true, enqueued: false } })
    }
    calls.get += 1
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF })
  })
  return calls
}

async function openDetail(page: Page, name: string) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NO })).toBeVisible()
  return page.locator('header').filter({ hasText: ORDER_NO }).getByRole('button', { name })
}

for (const lang of ['de', 'en'] as const) {
  for (const viewport of VIEWPORTS) {
    const copy = LABELS[lang]
    const suffix = `${lang}-${viewport.name}`

    test.describe(`AUT-2502 job card PDF (${suffix})`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
      })

      test(`WHEN the detail shows the action THEN it carries the one name, and the old name is gone (${suffix})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockOrder(page, lang)
        await mockPdf(page)
        const button = await openDetail(page, copy.name)
        await expect(button).toBeVisible()
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await expect(page.getByRole('button', { name: /Jobkarte drucken|Print job card/ })).toHaveCount(0)
        await testInfo.attach(`aut2502-detail-name-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })

      test(`WHEN the action is triggered THEN the button loads, one request runs on double click, the PDF downloads and the toast confirms (${suffix})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockOrder(page, lang)
        const calls = await mockPdf(page, { delayMs: 800 })
        const button = await openDetail(page, copy.name)
        const download = page.waitForEvent('download')
        await button.dblclick()
        await expect(page.getByText(copy.generating)).toBeVisible()
        await expect(button).toBeDisabled()
        await testInfo.attach(`aut2502-loading-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect((await download).suggestedFilename()).toBe('job_card_wo_2026_0071.pdf')
        await expect(page.getByText(copy.done)).toBeVisible()
        await expect(button).toBeEnabled()
        expect(calls.post, 'one generate request despite the double click').toBe(1)
        expect(calls.get).toBe(1)
        await testInfo.attach(`aut2502-downloaded-toast-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })

      test(`WHEN generation fails THEN an error toast shows and the button is active again (${suffix})`, async ({ page }, testInfo) => {
        await mockOrder(page, lang)
        await mockPdf(page, { fail: true })
        const button = await openDetail(page, copy.name)
        await button.click()
        await expect(page.getByText(copy.done)).toHaveCount(0)
        await expect(page.getByText(/boom|PDF/i).first()).toBeVisible()
        await expect(button).toBeEnabled()
        await testInfo.attach(`aut2502-error-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    })
  }
}
