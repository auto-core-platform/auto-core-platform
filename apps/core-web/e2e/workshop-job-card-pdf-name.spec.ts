import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { trackErrors } from './utils/track-errors'
import { openDocumentsMenu } from './utils/workshop-order-page'
import { heightOf } from './utils/height-of'

/**
 * AUT-2502: the job card PDF action has one name in the list and in the detail ("Werkstattkarte (PDF)" / "Job card (PDF)"),
 * stays a download and gives visible feedback (blocked entry while it runs, success toast, error toast, one request at a time).
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-job-card'
const ORDER_NO = 'WO-2026-0071'
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]
const LABELS = {
  de: { documents: deWorkshop.orderPage.documents, name: 'Werkstattkarte (PDF)', file: 'werkstattkarte_wo_2026_0071.pdf', generating: 'Werkstattkarte (PDF) wird erstellt…', done: 'Werkstattkarte (PDF) heruntergeladen', errorToast: 'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.' },
  en: { documents: enWorkshop.orderPage.documents, name: 'Job card (PDF)', file: 'job_card_wo_2026_0071.pdf', generating: 'Creating job card (PDF)…', done: 'Job card (PDF) downloaded', errorToast: 'An unexpected server error occurred.' },
} as const
const MORE_ACTIONS = { de: 'Weitere Aktionen', en: 'More actions' } as const
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n')

async function mockOrder(page: Page, lang: 'de' | 'en') {
  await page.addInitScript((l) => window.localStorage.setItem('acp:ui-language', l), lang)
  const empty = { data: [] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  for (const [matcher, body] of [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', empty],
    ['/api/purchase-orders/capped-count', { count: 0, isCapped: false }],
    ['/api/workshop/orders/capped-count', { count: 0, isCapped: false }],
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, json: createMockListResponse([order]) })
  })
}

/** Opens the peek sheet of the order in the list and returns the job card action from its "more actions" menu. */
async function openListAction(page: Page, lang: 'de' | 'en', name: string) {
  await page.goto(`/workshop/orders?peek=${ORDER_ID}`)
  const sheet = page.getByTestId('entity-peek-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: MORE_ACTIONS[lang] }).click()
  const action = page.getByTestId('entity-peek-more-actions').getByText(name, { exact: true })
  await expect(action).toBeVisible()
  return action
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

/** Opens the order and its documents menu; returns the job card entry. */
async function openDetail(page: Page, copy: (typeof LABELS)[keyof typeof LABELS]) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NO })).toBeVisible()
  return openEntry(page, copy)
}

const openEntry = async (page: Page, copy: (typeof LABELS)[keyof typeof LABELS]) =>
  (await openDocumentsMenu(page, copy.documents)).getByRole('menuitem', { name: copy.name, exact: true })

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
        const entry = await openDetail(page, copy)
        await expect(entry).toBeVisible()
        await expect.poll(heightOf(entry)).toBeGreaterThanOrEqual(44)
        await expect(page.getByRole('menuitem', { name: /Jobkarte drucken|Print job card/ })).toHaveCount(0)
        await testInfo.attach(`aut2502-detail-name-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })

      test(`WHEN the list and the detail show the action THEN both carry the same name (${suffix})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockOrder(page, lang)
        await mockPdf(page)
        const listAction = await openListAction(page, lang, copy.name)
        const listName = (await listAction.innerText()).trim()
        await testInfo.attach(`aut2502-list-name-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        await expect(page.getByTestId('entity-peek-more-actions').getByText(/Jobkarte drucken|Print job card|Werkstattkarte als PDF|Job card PDF$/)).toHaveCount(0)
        const detailEntry = await openDetail(page, copy)
        const detailName = (await detailEntry.innerText()).trim()
        expect(listName).toBe(copy.name)
        expect(detailName, 'list and detail never show different names').toBe(listName)
        await testInfo.attach(`aut2502-same-name-detail-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })

      test(`WHEN the action is triggered THEN the entry is blocked until the PDF is there, one request runs, the PDF downloads and the toast confirms (${suffix})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockOrder(page, lang)
        const calls = await mockPdf(page, { delayMs: 2000 })
        const entry = await openDetail(page, copy)
        const download = page.waitForEvent('download')
        await entry.click()
        await expect(page.getByText(copy.generating)).toBeVisible()
        const again = await openEntry(page, copy)
        await expect(again).toBeDisabled()
        await testInfo.attach(`aut2502-loading-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect((await download).suggestedFilename()).toBe(copy.file)
        await expect(page.getByText(copy.done)).toBeVisible()
        await expect(again).toBeEnabled()
        expect(calls.post, 'one generate request').toBe(1)
        expect(calls.get).toBe(1)
        await testInfo.attach(`aut2502-downloaded-toast-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })

      test(`WHEN generation fails THEN an error toast shows and the entry is active again (${suffix})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockOrder(page, lang)
        await mockPdf(page, { fail: true })
        const entry = await openDetail(page, copy)
        await entry.click()
        await expect(page.getByText(copy.done)).toHaveCount(0)
        const toast = page.locator('[data-sonner-toast][data-type="error"]')
        await expect(toast).toBeVisible()
        await expect(toast).toHaveText(copy.errorToast)
        await expect(page.getByText('boom')).toHaveCount(0)
        await expect(await openEntry(page, copy)).toBeEnabled()
        await testInfo.attach(`aut2502-error-${suffix}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors.filter((e) => !/500/.test(e))).toEqual([])
      })
    })
  }
}
