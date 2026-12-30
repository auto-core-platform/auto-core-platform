import { expect, test, type Page } from '@playwright/test'
import { draftTitlePattern, openInvoiceDraft } from './utils/invoice-draft'
import { AutoCorePage } from './pom/AutoCorePage'
import { heightOf } from './utils/height-of'
import { createMockInvoiceDraft } from './utils/mock-factories'

/** AUT-3323: two sessions on one draft. A save on a stale version is refused and shown, nothing is overwritten. */

/** The server side both sessions share: one stored draft with the version check of the API. */
function createDraftServer() {
  let saves = 0
  let stored = { ...createMockInvoiceDraft({ id: 'inv-draft-3323' }), updatedAt: '2026-09-21T10:00:00.000Z' }
  const statuses: number[] = []

  const attach = async (page: Page, user: string, delayMs = 0) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${stored.id}`), async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: stored })
      const body = route.request().postDataJSON() as {
        expectedUpdatedAt?: string
        items: Array<{ description: string; quantity: number; unitPrice: number; taxRate: number }>
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (body.expectedUpdatedAt !== stored.updatedAt) {
        statuses.push(409)
        return route.fulfill({
          status: 409,
          json: { statusCode: 409, code: 'INVOICE_DRAFT_VERSION_STALE', message: 'stale', params: { changedBy: stored.changedBy } },
        })
      }
      saves += 1
      stored = {
        ...stored,
        changedBy: user,
        updatedAt: `2026-09-21T10:00:0${saves}.000Z`,
        items: body.items.map((item, index) => ({
          id: `line-${saves}-${index}`,
          description: item.description,
          quantity: String(item.quantity),
          unit_price: String(item.unitPrice),
          tax_rate: String(item.taxRate),
          line_total: String(item.quantity * item.unitPrice),
        })),
      } as typeof stored
      statuses.push(200)
      return route.fulfill({ json: stored })
    })
  }

  return { attach, statuses, draft: () => stored }
}

const firstDescription = (page: Page) => page.locator('input[id$="-description"], textarea[id$="-description"]').first()
const firstPrice = (page: Page) => page.locator('input[id$="-price"]').first()

for (const [locale, width] of [['de', 375], ['en', 1280]] as const) {
  test(`WHEN another person saved the draft THEN my save is refused, named and reloadable (${locale}, ${width}px)`, async ({ browser }, testInfo) => {
    const server = createDraftServer()
    const open = async (user: string) => {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      const page = await context.newPage()
      const opened = await openInvoiceDraft(page, locale, server.draft())
      // Registered after the shared mocks, so it takes the invoice reads and writes over.
      await server.attach(page, user)
      return { context, page, copy: opened.copy }
    }
    const a = await open('Anna A')
    const b = await open('Bernd B')

    await firstDescription(b.page).fill('Andere Person')
    await expect.poll(() => server.statuses).toEqual([200])
    await firstPrice(a.page).fill('51')

    const notice = a.page.getByTestId('invoice-draft-conflict')
    await expect(notice).toContainText(a.copy.invoices.draft.conflict.changedBy.replace('{{name}}', 'Bernd B'))
    await expect(notice).toContainText(a.copy.invoices.draft.conflict.unsaved)
    expect(server.statuses).toEqual([200, 409])
    expect(server.draft().items[0].description).toBe('Andere Person')
    const reload = notice.getByRole('button', { name: a.copy.invoices.draft.conflict.reload })
    await expect.poll(heightOf(reload)).toBeGreaterThanOrEqual(44)
    await testInfo.attach(`invoice-draft-conflict-${locale}-${width}`, { body: await a.page.screenshot(), contentType: 'image/png' })

    await reload.click()
    await expect(firstDescription(a.page)).toHaveValue('Andere Person')
    await expect(notice).toHaveCount(0)
    await testInfo.attach(`invoice-draft-conflict-reloaded-${locale}-${width}`, { body: await a.page.screenshot(), contentType: 'image/png' })

    await firstPrice(a.page).fill('52')
    await expect.poll(() => server.statuses).toEqual([200, 409, 200])
    await a.context.close()
    await b.context.close()
  })
}

test('WHEN I keep typing while my own save is still running THEN no conflict appears', async ({ page }, testInfo) => {
  const server = createDraftServer()
  await openInvoiceDraft(page, 'de', server.draft())
  await server.attach(page, 'Anna A', 1500)

  const firstSave = page.waitForRequest((request) => request.method() === 'PATCH')
  await firstPrice(page).fill('51')
  await firstSave
  await firstPrice(page).fill('52')

  await expect.poll(() => server.statuses, { timeout: 10_000 }).toEqual([200, 200])
  expect(server.draft().items[0].unit_price).toBe('52')
  await expect(page.getByTestId('invoice-draft-conflict')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: draftTitlePattern(server.draft().draft_number) })).toBeVisible()
  await testInfo.attach('invoice-draft-own-typing-no-conflict-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
