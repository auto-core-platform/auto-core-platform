import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1769: Bearbeitungsstand je Fall der Liste "Gewährleistung fällig" (Ergebnis erfassen, Stand, Filter, Auftrag). */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'
const FOLLOW_UPS = '/api/follow-ups'
const followUp = deVehicles.followUp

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

const baseRows = () =>
  [1, 2, 3].map((n) => ({
    id: `gwl-fu-${n}`,
    sale_number: `V-${2000 + n}`,
    vehicle_id: `veh-fu-${n}`,
    customer_id: `cust-fu-${n}`,
    vehicle: { id: `veh-fu-${n}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-FU${n}`, vin: null },
    customer: { id: `cust-fu-${n}`, first_name: 'Maria', last_name: `Gruber ${n}`, company_name: null },
    handed_over_at: '2026-01-10T00:00:00.000Z',
    gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
    presumption_ends_on: null,
    gewaehrleistung_rule_version: null,
    stand: 'OPEN' as 'OPEN' | 'IN_PROGRESS' | 'DONE',
    follow_up: null as Entry | null,
    site: undefined as { id: string; name: string } | undefined,
    work_order:
      n === 3
        ? { id: 'wo-fu-3', order_number: 'WO-2026-0009', status: 'SCHEDULED', scheduled_start_at: '2026-12-12T08:00:00.000Z' }
        : null,
  }))

/** Server state of the mock: entries per sale (newest first); the list answers by the requested stand. */
async function mockFollowUps(page: Page, options: { failSave?: boolean } = {}) {
  const rows = baseRows()
  const history = new Map<string, Entry[]>()
  const standOf = (row: (typeof rows)[number]) => row.stand
  const filterRows = (all: typeof rows, params: URLSearchParams) => {
    const stand = params.get('followUpStand') ?? 'ALL'
    const siteId = params.get('siteId') ?? 'e2e-site-id'
    return all.filter((row) => {
      if (siteId !== 'ALL' && row.site && row.site.id !== siteId) return false
      if (stand === 'ALL') return true
      if (stand === 'ACTIVE') return standOf(row) !== 'DONE'
      return standOf(row) === stand
    })
  }
  await mockCursorList(page, { path: API, rows, filterRows, unpaged: 'offset' })
  await page.route(AutoCorePage.apiRouteMatcher(API), async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('pagination') === 'cursor') {
      await route.fallback()
      return
    }
    const data = filterRows(rows, url.searchParams)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data, meta: { total: data.length, page: 1, pageSize: data.length, pageCount: 1 } }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(FOLLOW_UPS), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      const id = new URL(request.url()).searchParams.get('subject_id') ?? ''
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: history.get(id) ?? [] }) })
      return
    }
    if (options.failSave) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      return
    }
    const body = request.postDataJSON() as { subject_id: string; outcome: Entry['outcome']; note?: string; follow_up_on?: string }
    const row = rows.find((candidate) => candidate.id === body.subject_id)
    // Like the API: "Termin vereinbart" closes a case only with a booked order.
    const closed = body.outcome === 'DECLINED' || row?.work_order != null
    const entry: Entry = {
      id: `fu-${history.size}-${Date.now()}`,
      outcome: body.outcome,
      status: closed ? 'DONE' : 'IN_PROGRESS',
      note: body.note ?? null,
      follow_up_on: body.follow_up_on ?? null,
      actor_name: 'Eva Berger',
      created_at: '2026-12-09T09:00:00.000Z',
      is_current: true,
    }
    const earlier = (history.get(body.subject_id) ?? []).map((e) => ({ ...e, is_current: false }))
    history.set(body.subject_id, [entry, ...earlier])
    if (row) Object.assign(row, { follow_up: entry, stand: entry.status })
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(entry) })
  })
  /** A booking or cancellation in the workshop, as the list answers it on the next load. */
  const setAppointment = (plate: string, booked: boolean) => {
    const row = rows.find((candidate) => candidate.vehicle.plate === plate)
    if (!row) throw new Error(`no row ${plate}`)
    row.work_order = booked
      ? { id: 'wo-new', order_number: 'WO-2026-0072', status: 'SCHEDULED', scheduled_start_at: '2027-01-08T08:00:00.000Z' }
      : null
    row.stand = booked ? 'DONE' : row.follow_up ? 'IN_PROGRESS' : 'OPEN'
  }
  return { rows, setAppointment }
}

/**
 * Collects console errors, page errors and failed list / follow-up responses (status >= 400) of the flow. "Failed to
 * load resource" console lines are covered by the response check, scoped to the two APIs, so unmocked shell calls
 * (sites, saved views) do not count.
 */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    const url = response.url()
    if (response.status() >= 400 && (url.includes(API) || url.includes(FOLLOW_UPS))) errors.push(`http ${response.status()}: ${url}`)
  })
  return errors
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
  await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
  await expect(rowLocator(page, width).first()).toBeVisible()
}

async function recordFollowUp(page: Page, width: number, plate: string, outcomeLabel: string, note: string) {
  await rowLocator(page, width).filter({ hasText: plate }).getByRole('button', { name: followUp.action }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox', { name: followUp.outcome }).click()
  await page.getByRole('option', { name: outcomeLabel, exact: true }).click()
  await dialog.getByLabel(followUp.note).fill(note)
  return dialog
}

test.describe('Gewährleistung fällig: Bearbeitungsstand (AUT-1769)', () => {
  for (const width of [1280, 375]) {
    test(`records a result and the stand stays after a reload (${width}px)`, async ({ page }, testInfo) => {
      await mockFollowUps(page)
      const errors = collectBrowserErrors(page)
      await open(page, width)
      await expect(rowLocator(page, width).first().getByText(followUp.stand.OPEN, { exact: true })).toBeVisible()
      await attach(testInfo, `gewaehrleistung-follow-up-open-de-${width}`, page)

      const dialog = await recordFollowUp(page, width, 'W-FU1', followUp.outcomes.NO_ANSWER, 'Mailbox, morgen erneut')
      await attach(testInfo, `gewaehrleistung-follow-up-dialog-de-${width}`, page)
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect(dialog).toHaveCount(0)

      const row = rowLocator(page, width).filter({ hasText: 'W-FU1' })
      await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
      await expect(row.getByText('Mailbox, morgen erneut')).toBeVisible()
      await expect(row.getByText(/Eva Berger/)).toBeVisible()

      await page.reload()
      await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `gewaehrleistung-follow-up-in-progress-de-${width}`, page)
      expect(errors).toEqual([])
    })
  }

  const otherSiteViews = [
    { name: 'all-sites', filter: 'ALL', scope: 'Alle Standorte', rowCount: 3 },
    { name: 'other-site', filter: 'site-graz', scope: 'Graz', rowCount: 1 },
  ]
  for (const view of otherSiteViews) {
    for (const width of [1280, 375]) {
      test(`records a case of another site with "${view.scope}" selected (${width}px)`, async ({ page }, testInfo) => {
        await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
          route.fulfill({
            json: [
              { id: 'e2e-site-id', code: 'WIE', name: 'Wien', legalEntityId: 'le-1' },
              { id: 'site-graz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1' },
            ],
          }),
        )
        const { rows } = await mockFollowUps(page)
        rows.forEach((row, index) => {
          row.site = index === 0 ? { id: 'site-graz', name: 'Graz' } : { id: 'e2e-site-id', name: 'Wien' }
        })
        const errors = collectBrowserErrors(page)
        const siteSelect = page.getByLabel(deVehicles.gewaehrleistungDue.siteAria, { exact: true })
        const showView = async () => {
          await siteSelect.selectOption(view.filter)
          await expect(page.getByText(`Standort: ${view.scope}`)).toBeVisible()
          await expect(rowLocator(page, width)).toHaveCount(view.rowCount)
        }
        await open(page, width)
        await showView()
        if (width < 768) await expectNoPageScroll(page)

        const dialog = await recordFollowUp(page, width, 'W-FU1', followUp.outcomes.REACHED, 'Ruft zurück')
        await expect(dialog.getByText(followUp.history.empty)).toBeVisible()
        await expect(dialog.getByText(followUp.history.error)).toHaveCount(0)
        await dialog.getByRole('button', { name: 'Speichern' }).click()
        await expect(dialog).toHaveCount(0)

        const row = rowLocator(page, width).filter({ hasText: 'W-FU1' })
        await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
        // The site column only shows for "all sites"; a single selected site is named in the header.
        if (view.filter === 'ALL') await expect(row.getByText('Graz', { exact: true })).toBeVisible()
        await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
        await attach(testInfo, `gewaehrleistung-follow-up-${view.name}-de-${width}`, page)

        // A reload drops the success toast, so it cannot cover the history; the site filter stays in the URL (AUT-2865).
        await page.reload()
        await showView()
        await row.getByRole('button', { name: followUp.action }).click()
        const history = dialog.getByRole('region', { name: followUp.history.title })
        await expect(history.getByText('Ruft zurück')).toBeVisible()
        await expect(history.getByText(followUp.history.error)).toHaveCount(0)
        await history.getByText('Ruft zurück').scrollIntoViewIfNeeded()
        await attach(testInfo, `gewaehrleistung-follow-up-${view.name}-history-de-${width}`, page)
        expect(errors).toEqual([])
      })
    }
  }

  test('a finished case leaves the default view and shows under "Erledigt"', async ({ page }, testInfo) => {
    await mockFollowUps(page)
    const errors = collectBrowserErrors(page)
    await open(page, 1280)
    const dialog = await recordFollowUp(page, 1280, 'W-FU2', followUp.outcomes.DECLINED, 'Kein Bedarf')
    await dialog.getByRole('button', { name: 'Speichern' }).click()

    await expect(rowLocator(page, 1280).filter({ hasText: 'W-FU2' })).toHaveCount(0)
    await expect(rowLocator(page, 1280)).toHaveCount(2)
    await attach(testInfo, 'gewaehrleistung-follow-up-done-hidden-de-1280', page)

    await page.getByLabel(followUp.filterAria).selectOption('DONE')
    await expect(rowLocator(page, 1280)).toHaveCount(1)
    await expect(rowLocator(page, 1280).filter({ hasText: 'W-FU2' }).getByText(followUp.stand.DONE, { exact: true })).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-follow-up-done-filter-de-1280', page)
    expect(errors).toEqual([])
  })

  for (const width of [1280, 375]) {
    test(`"Termin vereinbart" without an appointment stays in the list as missing (${width}px)`, async ({ page }, testInfo) => {
      await mockFollowUps(page)
      const errors = collectBrowserErrors(page)
      await open(page, width)
      const dialog = await recordFollowUp(page, width, 'W-FU1', followUp.outcomes.APPOINTMENT_BOOKED, 'Kommt im Jänner')
      await dialog.getByRole('button', { name: 'Speichern' }).click()
      await expect(dialog).toHaveCount(0)

      const row = rowLocator(page, width).filter({ hasText: 'W-FU1' })
      await expect(row.getByText(followUp.stand.IN_PROGRESS, { exact: true })).toBeVisible()
      await expect(row.getByText(followUp.appointmentMissing, { exact: true })).toBeVisible()
      // Reload: the stand is served by the list, and the save toast is gone from the layout check.
      await page.reload()
      await expect(row.getByText(followUp.appointmentMissing, { exact: true })).toBeVisible()
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `gewaehrleistung-appointment-missing-de-${width}`, page)
      expect(errors).toEqual([])
    })
  }

  test('a booked appointment closes the case and a cancellation brings it back', async ({ page }, testInfo) => {
    const server = await mockFollowUps(page)
    const errors = collectBrowserErrors(page)
    await open(page, 1280)
    const row = rowLocator(page, 1280).filter({ hasText: 'W-FU1' })

    server.setAppointment('W-FU1', true)
    await page.reload()
    await expect(rowLocator(page, 1280)).toHaveCount(2)
    await expect(row).toHaveCount(0)
    await page.getByLabel(followUp.filterAria).selectOption('DONE')
    await expect(row.getByText(followUp.stand.BOOKED, { exact: true })).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-appointment-booked-de-1280', page)

    server.setAppointment('W-FU1', false)
    await page.reload()
    // The chosen stand stays in the URL (AUT-2865): back to the default view, which holds the reopened case.
    await expect(page.getByLabel(followUp.filterAria)).toHaveValue('DONE')
    await page.getByLabel(followUp.filterAria).selectOption('ACTIVE')
    await expect(row.getByText(followUp.stand.OPEN, { exact: true })).toBeVisible()
    await attach(testInfo, 'gewaehrleistung-appointment-cancelled-de-1280', page)
    expect(errors).toEqual([])
  })
})
