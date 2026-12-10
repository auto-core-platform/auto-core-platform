import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-1929: "Gesendet" list of the estimates with phone, customer link, time left and the follow-up stand. */
const PATH = '/workshop/estimates'
const LIST_API = '/api/workshop/estimates'
const followUp = deVehicles.followUp
const DAY = 86_400_000
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString()

type Entry = {
  id: string
  outcome: 'REACHED' | 'NO_ANSWER' | 'APPOINTMENT_BOOKED' | 'DECLINED'
  status: 'IN_PROGRESS' | 'DONE'
  note: string | null
  follow_up_on: string | null
  actor_name: string | null
  created_at: string
  is_current: boolean
}

const estimate = (n: number, overrides: Record<string, unknown> = {}) => ({
  version_id: `ver-fu-${n}`,
  estimate_number: `KV-2026-010${n}`,
  version: 1,
  status: 'SENT',
  order_id: `order-fu-${n}`,
  order_number: `WO-2026-010${n}`,
  customer_id: `cust-fu-${n}`,
  customer_name: `Gruber ${n} GmbH`,
  vehicle_plate: `W-KV${n}`,
  sent_at: '2026-12-01T08:00:00.000Z',
  valid_until: inDays(10),
  decided_at: null,
  total_gross: '480.00',
  customer_phone: null,
  phone_consent_allowed: false,
  follow_up: null as Entry | null,
  ...overrides,
})

const baseRows = () => [
  estimate(1, { valid_until: inDays(2), customer_phone: '+43 660 1111111', phone_consent_allowed: true }),
  estimate(2, { valid_until: inDays(10), customer_phone: '+43 660 2222222', phone_consent_allowed: false }),
  estimate(3, { valid_until: inDays(1), customer_phone: null }),
]

async function mockEstimates(page: Page, options: { failSave?: boolean; rows?: ReturnType<typeof baseRows> } = {}) {
  const rows = options.rows ?? baseRows()
  await mockCursorList(page, { path: LIST_API, rows, unpaged: 'offset' })
  const history = new Map<string, Entry[]>()
  await page.route(/\/api\/workshop\/estimates\/[^/]+\/follow-ups$/, async (route) => {
    const request = route.request()
    const id = new URL(request.url()).pathname.split('/').at(-2) ?? ''
    if (request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: history.get(id) ?? [] }) })
      return
    }
    if (options.failSave) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      return
    }
    const body = request.postDataJSON() as { outcome: Entry['outcome']; note?: string; follow_up_on?: string }
    const entry: Entry = {
      id: `fu-${Date.now()}`,
      outcome: body.outcome,
      status: body.outcome === 'APPOINTMENT_BOOKED' || body.outcome === 'DECLINED' ? 'DONE' : 'IN_PROGRESS',
      note: body.note ?? null,
      follow_up_on: body.follow_up_on ?? null,
      actor_name: 'Eva Berger',
      created_at: '2026-12-10T09:00:00.000Z',
      is_current: true,
    }
    history.set(id, [entry, ...(history.get(id) ?? []).map((e) => ({ ...e, is_current: false }))])
    const row = rows.find((candidate) => candidate.version_id === id)
    if (row) row.follow_up = entry
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(entry) })
  })
}

/** Console errors, page errors and failed list / follow-up responses of the flow. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes(LIST_API)) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function open(page: Page, width: number, path = PATH) {
  await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
  await new AutoCorePage(page, deWorkshop.estimateList.title).navigate(path)
  await expect(rowLocator(page, width).first()).toBeVisible()
}

async function fillFollowUp(page: Page, width: number, plate: string, outcomeLabel: string, note: string) {
  await rowLocator(page, width).filter({ hasText: plate }).getByRole('button', { name: followUp.action }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox', { name: followUp.outcome }).click()
  await page.getByRole('option', { name: outcomeLabel, exact: true }).click()
  await dialog.getByLabel(followUp.note).fill(note)
  return dialog
}

test.describe('Kostenvoranschläge "Gesendet": Nachfassen (AUT-1929)', () => {
  for (const width of [1280, 375]) {
    test(`shows phone, customer link and time left in the row (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      const errors = collectBrowserErrors(page)
      await open(page, width)

      const callable = rowLocator(page, width).filter({ hasText: 'KV-2026-0101' })
      await expect(callable.getByRole('link', { name: '+43 660 1111111' })).toHaveAttribute('href', 'tel:+43 660 1111111')
      await expect(callable.getByTestId('customer-name-link')).toHaveAttribute('href', '/customers/cust-fu-1')
      await expect(callable.getByText('läuft in 2 Tagen ab')).toBeVisible()
      await expect(callable.getByTestId('estimate-expiry')).toHaveAttribute('data-urgent', 'true')

      const noConsent = rowLocator(page, width).filter({ hasText: 'KV-2026-0102' })
      await expect(noConsent.getByTestId('customer-no-call-badge')).toBeVisible()
      await expect(noConsent.getByRole('link', { name: '+43 660 2222222' })).toHaveCount(0)
      await expect(noConsent.getByTestId('estimate-expiry')).toHaveAttribute('data-urgent', 'false')

      await expect(rowLocator(page, width).filter({ hasText: 'KV-2026-0103' }).getByText('läuft morgen ab')).toBeVisible()
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `estimates-contact-expiry-de-${width}`, page)
      expect(errors).toEqual([])
    })

    test(`records a follow-up and the stand shows after a reload (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      const errors = collectBrowserErrors(page)
      await open(page, width)
      await expect(rowLocator(page, width).first().getByText(followUp.stand.OPEN, { exact: true })).toBeVisible()

      const dialog = await fillFollowUp(page, width, 'KV-2026-0101', followUp.outcomes.NO_ANSWER, 'Mailbox, morgen erneut')
      await attach(testInfo, `estimates-follow-up-dialog-de-${width}`, page)
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`${PATH}$`))

      const row = rowLocator(page, width).filter({ hasText: 'KV-2026-0101' })
      await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
      await expect(row.getByText('Mailbox, morgen erneut')).toBeVisible()
      await expect(row.getByText(/Eva Berger/)).toBeVisible()

      await page.reload()
      await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `estimates-follow-up-in-progress-de-${width}`, page)
      expect(errors).toEqual([])
    })
  }

  for (const width of [1280, 375]) {
    test(`sorts by expiry, the estimate that runs out first on top (${width}px)`, async ({ page }, testInfo) => {
      await mockEstimates(page)
      await open(page, width, `${PATH}?sortField=valid_until&sortDirection=asc`)

      const rows = rowLocator(page, width)
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toContainText('KV-2026-0103')
      await expect(rows.nth(1)).toContainText('KV-2026-0101')
      await expect(rows.nth(2)).toContainText('KV-2026-0102')
      await expect(rows.nth(0).getByText('läuft morgen ab')).toBeVisible()
      await attach(testInfo, `estimates-sorted-by-expiry-de-${width}`, page)
    })
  }

  test('keeps the dialog open and shows an error when saving fails', async ({ page }, testInfo) => {
    await mockEstimates(page, { failSave: true })
    await open(page, 375)
    const dialog = await fillFollowUp(page, 375, 'KV-2026-0101', followUp.outcomes.REACHED, 'Test')
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.locator('[data-sonner-toast]')).toContainText(/unerwarteter Fehler/)
    await expect(dialog).toBeVisible()
    await attach(testInfo, 'estimates-follow-up-error-de-375', page)
  })

  test('shows the empty state when no estimate is open', async ({ page }, testInfo) => {
    await mockEstimates(page, { rows: [] })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, deWorkshop.estimateList.title).navigate(PATH)
    await expect(page.getByText(deWorkshop.estimateList.empty)).toBeVisible()
    await attach(testInfo, 'estimates-follow-up-empty-de-375', page)
  })
})
