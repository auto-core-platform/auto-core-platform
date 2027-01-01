import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-2821: merge the open customer into a chosen one; an old link of a merged record leads to the target. */
const SOURCE = { id: 'cust-merge-source', first_name: 'Max', last_name: 'Mustermann', email: 'max.alt@example.com', phone: '+43 660 1234567' }
const TARGET = { id: 'cust-merge-target', first_name: 'Maximilian', last_name: 'Mustermann', email: 'max@example.com', phone: null }
const COUNTS = { vehicles: 1, workshopOrders: 2, salesOrders: 0, invoices: 2, legacyDocuments: 0, tyreSets: 1, notes: 1 }

type Options = {
  role?: 'ADMIN' | 'ACCOUNTING'
  blockedBy?: string | null
  /** The API answers the source id with the target record, as after a merge. */
  merged?: boolean
}

async function mockApi(page: Page, { role = 'ADMIN', blockedBy = null, merged = false }: Options = {}) {
  const merges: unknown[] = []
  await mockNoLegacyDocuments(page)
  await ensureDefaultScopeContextHandshake(page)
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/customers/${SOURCE.id}/notes`, `/api/customers/${TARGET.id}/notes`]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/customers\/[^/]+\/activity/), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill({ json: createMockListResponse([createMockCustomer(SOURCE), createMockCustomer(TARGET)]) }),
  )
  // After the POST the API behaves like the real one: the source id answers with the target, its preview is gone.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${SOURCE.id}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse(merged || merges.length > 0 ? TARGET : SOURCE) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${TARGET.id}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse(TARGET) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${SOURCE.id}/merge/preview`), (route) => {
    if (merges.length > 0) return route.fulfill({ status: 404, json: { code: 'CUSTOMER_NOT_FOUND' } })
    return route.fulfill({
      json: {
        source: { customer: createMockCustomer(SOURCE), counts: COUNTS },
        target: { customer: createMockCustomer(TARGET), counts: COUNTS },
        defaultFieldSources: { name: 'target', email: 'target', phone: 'source' },
        phones: [{ phone: SOURCE.phone, kind: null, note: null, side: 'source' }],
        phoneLimit: 5,
        blockedBy,
      },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${SOURCE.id}/merge`), (route) => {
    merges.push(route.request().postDataJSON())
    return route.fulfill({ json: { targetCustomerId: TARGET.id } })
  })
  return merges
}

async function openDialogAndPickTarget(page: Page, copy: typeof deCustomers.merge) {
  await page.getByRole('button', { name: copy.action, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: copy.title })
  await expect(dialog.getByRole('button', { name: copy.confirm })).toBeDisabled()
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(copy.reasonTarget)
  await expect(dialog.getByRole('combobox', { name: copy.target })).toHaveAttribute('aria-required', 'true')
  await dialog.getByRole('combobox', { name: copy.target }).click()
  await page.getByRole('option', { name: /Maximilian/ }).click()
  return dialog
}

for (const { code, copy, width } of [
  { code: 'de', copy: deCustomers.merge, width: 375 },
  { code: 'en', copy: enCustomers.merge, width: 1280 },
] as const) {
  test(`WHEN two customers are merged in ${code} at ${width}px THEN the preview shows both and the target opens`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    if (code === 'en') await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
    const merges = await mockApi(page)
    await page.goto(`/customers/${SOURCE.id}`)

    const dialog = await openDialogAndPickTarget(page, copy)
    await expect(dialog.getByTestId('customer-merge-counts')).toContainText(copy.counts.workshopOrders)
    await dialog.getByRole('group', { name: copy.groups.email }).getByRole('radio', { name: /max\.alt/ }).check()
    const confirm = dialog.getByRole('button', { name: copy.confirm })
    await expect(confirm).toBeEnabled()
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await testInfo.attach(`customer-merge-preview-${code}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    // Also catches an error that is only shown for a moment while queries reload. Alerts of the page
    // itself that were there before the merge do not count.
    const alertsBefore = await page.getByRole('alert').allTextContents()
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(window, { seenAlerts: seen })
      new MutationObserver(() => {
        document.querySelectorAll('[role="alert"]').forEach((node) => seen.push(node.textContent ?? ''))
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    await confirm.click()
    await expect(page).toHaveURL(new RegExp(`/customers/${TARGET.id}$`))
    await expect(page.getByRole('heading', { name: /Maximilian Mustermann/ })).toBeVisible()
    expect(merges).toEqual([{ targetCustomerId: TARGET.id, fieldSources: { email: 'source' } }])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const seenAlerts = await page.evaluate(() => (window as unknown as { seenAlerts: string[] }).seenAlerts)
    expect(seenAlerts.filter((text) => !alertsBefore.includes(text))).toEqual([])
    await testInfo.attach(`customer-merge-done-${code}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('WHEN the pair cannot be merged THEN the reason is shown and nothing is sent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 })
  const merges = await mockApi(page, { blockedBy: 'CUSTOMER_MERGE_INVOICE_CONFLICT' })
  await page.goto(`/customers/${SOURCE.id}`)

  const dialog = await openDialogAndPickTarget(page, deCustomers.merge)
  await expect(dialog.getByRole('alert')).toContainText(deErrors.codes.CUSTOMER_MERGE_INVOICE_CONFLICT)
  await expect(dialog.getByRole('button', { name: deCustomers.merge.confirm })).toBeDisabled()
  await expect(dialog.getByTestId('disabled-reason')).toHaveText(deCustomers.merge.reasonBlocked)
  expect(merges).toEqual([])
  await testInfo.attach('customer-merge-blocked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN no other customer matches THEN the target search shows the empty state', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.goto(`/customers/${SOURCE.id}`)

  await page.getByRole('button', { name: deCustomers.merge.action, exact: true }).click()
  await page.getByRole('combobox', { name: deCustomers.merge.target }).click()
  await expect(page.getByText(deCustomers.merge.targetEmpty)).toBeVisible()
  await testInfo.attach('customer-merge-no-target-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the old link of a merged customer is opened THEN the target page is shown', async ({ page }, testInfo) => {
  await mockApi(page, { merged: true })
  await page.goto(`/customers/${SOURCE.id}?tab=vehicles`)

  await expect(page).toHaveURL(new RegExp(`/customers/${TARGET.id}\\?tab=vehicles$`))
  await expect(page.getByRole('heading', { name: /Maximilian Mustermann/ })).toBeVisible()
  await testInfo.attach('customer-merge-old-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN ACCOUNTING opens a customer THEN no merge action is offered', async ({ page }, testInfo) => {
  await mockApi(page, { role: 'ACCOUNTING' })
  await page.goto(`/customers/${SOURCE.id}`)

  await expect(page.getByRole('heading', { name: /Max Mustermann/ })).toBeVisible()
  await expect(page.getByRole('button', { name: deCustomers.merge.action, exact: true })).toHaveCount(0)
  await testInfo.attach('customer-merge-hidden-accounting-de', { body: await page.screenshot(), contentType: 'image/png' })
})
