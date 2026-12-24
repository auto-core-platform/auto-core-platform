import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2193: audit logs are paged, searched, sorted and filtered by the server; filters live in the URL. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const TOTAL = 193
const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: weekday >= 6, openTime: '07:30', closeTime: '17:00' }))

type Row = Record<string, unknown> & { entityId: string; occurredAt: string; actorUserId: string; action: string }

// Entry 0 is the newest, entry 192 the oldest; every entry sits one hour before the previous one.
const BASE = Date.UTC(2026, 10, 20, 12, 0, 0)
const rows: Row[] = Array.from({ length: TOTAL }, (_, index) => ({
  id: `audit-${index}`,
  tenantId: 'tenant-1',
  entityType: 'Invoice',
  entityId: index === TOTAL - 1 ? 'RE-2026-0007' : `RE-2026-${String(1000 + index)}`,
  action: index % 2 === 0 ? 'UPDATE' : 'CREATE',
  actorUserId: index % 3 === 0 ? 'user-anna' : 'user-bernd',
  actorName: index % 3 === 0 ? 'Anna Huber' : 'Bernd Mayer',
  actorRole: 'ADMIN',
  actorType: 'USER',
  requestId: `req-${index}`,
  source: 'API',
  ipAddress: null,
  userAgent: null,
  before: null,
  after: null,
  diff: null,
  changedFields: ['total'],
  redactedFields: [],
  occurredAt: new Date(BASE - index * 3_600_000).toISOString(),
}))

const oldestEntry = (page: Page) => page.getByRole('button', { name: /RE-2026-0007/ }).first()

const integrityOk = { status: 'OK', checkedEntries: TOTAL, checkedAt: '2026-11-20T12:00:00.000Z', firstBrokenIndex: null, anchorStatus: 'OK', anchoredAt: '2026-11-20T11:00:00.000Z', retentionYears: 7 }

type IntegrityMock = { status: number; body: unknown; checked?: unknown; checkStatus?: number }

async function installApi(page: Page, requests: URL[], integrity: IntegrityMock = { status: 200, body: integrityOk }, checks: string[] = []) {
  await page.route(/\/api\/audit-logs\/integrity$/, (route) =>
    route.fulfill({ status: integrity.status, contentType: 'application/json', body: JSON.stringify(integrity.body) }),
  )
  await page.route(/\/api\/audit-logs\/integrity\/check$/, (route) => {
    checks.push(route.request().method())
    if (integrity.checkStatus) return route.fulfill({ status: integrity.checkStatus, contentType: 'application/json', body: '{}' })
    return route.fulfill(json(integrity.checked ?? integrity.body))
  })
  await page.route(/\/api\/audit-logs(\?.*)?$/, (route: Route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const q = url.searchParams
    const search = (q.get('search') ?? '').toLowerCase()
    let matches = rows.filter(
      (row) =>
        (!q.get('action') || row.action === q.get('action')) &&
        (!q.get('actorUserId') || row.actorUserId === q.get('actorUserId')) &&
        (!q.get('startDate') || row.occurredAt >= q.get('startDate')!) &&
        (!q.get('endDate') || row.occurredAt <= q.get('endDate')!) &&
        (!q.get('entityType') || row.entityType === q.get('entityType')) &&
        (!search || row.entityId.toLowerCase().includes(search) || String(row.entityLabel ?? '').toLowerCase().includes(search)),
    )
    if (q.get('sortField') === 'entityId') {
      const dir = q.get('sortDirection') === 'asc' ? 1 : -1
      matches = [...matches].sort((a, b) => dir * a.entityId.localeCompare(b.entityId))
    }
    const limit = Number(q.get('limit') ?? 20)
    const pageNumber = Number(q.get('page') ?? 1)
    return route.fulfill(
      json({
        data: matches.slice((pageNumber - 1) * limit, pageNumber * limit),
        meta: { total: matches.length, page: pageNumber, limit, totalPages: Math.max(1, Math.ceil(matches.length / limit)) },
      }),
    )
  })
  await page.route(/\/api\/audit-logs\/entity-types$/, (route) =>
    route.fulfill(json({ data: ['Customer', 'Invoice', 'TenantApiKey'] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/tenant-members(\?.*)?$/, (route) =>
    route.fulfill(
      json({
        data: [
          { id: 'm1', tenantId: 'tenant-1', userId: 'user-anna', email: 'anna@example.test', firstName: 'Anna', lastName: 'Berger', role: 'ADMIN', isActive: true, invitationStatus: 'ACCEPTED', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
          { id: 'm2', tenantId: 'tenant-1', userId: 'user-bernd', email: 'bernd@example.test', firstName: 'Bernd', lastName: 'Huber', role: 'ADMIN', isActive: true, invitationStatus: 'ACCEPTED', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
        ],
        meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
}

for (const width of [375, 1280] as const) {
  test.describe(`Audit logs server-side list at ${width}px (AUT-2193)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('last page shows the oldest entry and the page count matches meta.total', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: URL[] = []
      await installApi(page, requests)
      await new AutoCorePage(page, '').navigate('/settings/audit-logs?page=10')

      await expect(oldestEntry(page)).toBeVisible()
      await expect(page.getByText(new RegExp(`${deCommon.dataTable.page}\\s*10\\s*${deCommon.dataTable.of}\\s*10`))).toBeVisible()
      expect(requests.at(-1)?.searchParams.get('page')).toBe('10')
      await expectNoPageScroll(page)
      await oldestEntry(page).scrollIntoViewIfNeeded()
      await page.screenshot({ fullPage: true }).then((body) => testInfo.attach(`audit-logs-last-page-de-${width}`, { body, contentType: 'image/png' }))
      expect(errors).toEqual([])
    })

    test('integrity OK shows no text and no subtitle, only an info icon (AUT-2456)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, [])
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      const panel = page.getByTestId('audit-integrity')
      await expect(panel).toHaveAttribute('data-status', 'OK')
      await expect(panel).toHaveText('')
      await expect(page.getByText(/Integrität geprüft|Aufbewahrung: mind\./)).toHaveCount(0)
      await expect(page.getByText('Änderungsverlauf und Aktivitäten einsehen.')).toHaveCount(0)
      await expect(panel.getByRole('button', { name: deSettings.auditLogs.integrity.hintLabel })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(panel.getByRole('button')).toHaveCount(1)
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-integrity-ok-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a broken chain is reported as an alert (AUT-2197)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, [], { status: 200, body: { ...integrityOk, status: 'BROKEN', checkedEntries: 41, firstBrokenIndex: 42 } })
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await expect(page.getByRole('alert').filter({ hasText: deSettings.auditLogs.integrity.broken.replace('{{index}}', '42') })).toBeVisible()
      await expect(page.getByTestId('audit-integrity').getByRole('alert')).toHaveCount(1)
      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'BROKEN')
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-integrity-broken-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a rechained chain that deviates from the external anchor is reported as an alert (AUT-2668)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, [], { status: 200, body: { ...integrityOk, anchorStatus: 'MISMATCH' } })
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'ANCHOR_MISMATCH')
      await expect(page.getByTestId('audit-integrity').getByRole('alert')).toHaveText(deSettings.auditLogs.integrity.anchorMismatch)
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-integrity-anchor-mismatch-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('a tenant without a stored result gets the check run once and then shows no text (AUT-2456)', async ({ page }, testInfo) => {
      const checks: string[] = []
      await installApi(page, [], { status: 200, body: { ...integrityOk, status: 'UNCHECKED', checkedAt: null, checkedEntries: 0 }, checked: integrityOk }, checks)
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'OK')
      await expect(page.getByTestId('audit-integrity')).toHaveText('')
      expect(checks).toEqual(['POST'])
      await testInfo.attach(`audit-integrity-first-check-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('a failing background check: unchecked tenant shows unavailable, a stored result stays visible (AUT-2197)', async ({ page }, testInfo) => {
      await installApi(page, [], { status: 200, checkStatus: 500, body: { ...integrityOk, status: 'UNCHECKED', checkedAt: null, checkedEntries: 0 } })
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')
      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'error')
      await expect(page.getByTestId('audit-integrity')).toContainText(deSettings.auditLogs.integrity.unavailable)
      await testInfo.attach(`audit-integrity-first-check-failed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.unrouteAll()
      await installApi(page, [], { status: 200, checkStatus: 500, body: integrityOk })
      await page.reload()
      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'OK')
      await expect(page.getByTestId('audit-integrity')).toHaveText('')
      await testInfo.attach(`audit-integrity-stored-after-failed-check-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('a failing integrity check shows a message and keeps the list usable (AUT-2197)', async ({ page }, testInfo) => {
      await installApi(page, [], { status: 500, body: { message: 'boom' } })
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await expect(page.getByTestId('audit-integrity')).toContainText(deSettings.auditLogs.integrity.unavailable)
      await expect(page.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'error')
      await expect(page.getByTestId('audit-integrity').locator('.text-success')).toHaveCount(0)
      await expect(oldestEntry(page).or(page.getByRole('button', { name: /RE-2026-1000/ }).first())).toBeVisible()
      await testInfo.attach(`audit-integrity-unavailable-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('search is sent to the server and finds an entry beyond the first 100', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: URL[] = []
      await installApi(page, requests)
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await page.getByPlaceholder(deSettings.auditLogs.searchPlaceholder).first().fill('RE-2026-0007')
      await expect(oldestEntry(page)).toBeVisible()
      await expect.poll(() => requests.some((url) => url.searchParams.get('search') === 'RE-2026-0007')).toBe(true)
      await expect(page).toHaveURL(/search=RE-2026-0007/)
      await testInfo.attach(`audit-logs-search-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('actor and period filters narrow the list server-side and live in the URL', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: URL[] = []
      await installApi(page, requests)
      await new AutoCorePage(page, '').navigate('/settings/audit-logs?filter_actor=user-anna&filter_from=2026-11-19&filter_to=2026-11-20')

      await expect.poll(() => requests.at(-1)?.searchParams.get('actorUserId')).toBe('user-anna')
      const last = requests.at(-1)!
      expect(last.searchParams.get('startDate')).toBe('2026-11-18T23:00:00.000Z')
      expect(last.searchParams.get('endDate')).toBe('2026-11-20T22:59:59.999Z')
      await expect(page.getByRole('combobox', { name: deSettings.auditLogs.filters.actor })).toContainText('Anna Berger')
      await expect(page).toHaveURL(/filter_actor=user-anna/)
      await testInfo.attach(`audit-logs-actor-period-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deSettings.auditLogs.filters.clearRange }).click()
      await expect(page).not.toHaveURL(/filter_from/)
      expect(errors).toEqual([])
    })

    for (const scenario of [
      { type: 'Customer', label: 'Hans Huber', term: 'Huber', id: '5b0c1c4e-7a41-4d51-9f3d-0f4b2f6f9a11', slug: 'huber' },
      { type: 'Invoice', label: 'RE-2026-0007', term: 'RE-2026-0007', id: '8f1d2c3a-0b6e-4e7a-9a52-3c1f5d7e2b44', slug: 're-2026-0007' },
    ]) {
      test(`AUT-2194: ${scenario.type} is picked by its German name and the search "${scenario.term}" finds the record by its stored label`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const requests: URL[] = []
        const matchRow: Row = {
          ...rows[0]!,
          id: `audit-${scenario.slug}`,
          entityType: scenario.type,
          entityId: scenario.id,
          entityLabel: scenario.label,
          changedFields: ['phone'],
        }
        await installApi(page, requests)
        await page.route(/\/api\/audit-logs\?.*/, (route) => {
          const url = new URL(route.request().url())
          requests.push(url)
          const q = url.searchParams
          const match = q.get('entityType') === scenario.type && (q.get('search') ?? '').toLowerCase() === scenario.term.toLowerCase()
          return route.fulfill(
            json({ data: match ? [matchRow] : [], meta: { total: match ? 1 : 0, page: 1, limit: 20, totalPages: 1 } }),
          )
        })
        await new AutoCorePage(page, '').navigate('/settings/audit-logs')

        const typeSelect = page.getByRole('combobox', { name: deSettings.auditLogs.filters.entityType })
        await typeSelect.click()
        await expect(page.getByRole('option', { name: deSettings.auditLogs.entityTypes.TenantApiKey })).toBeVisible()
        await expect(page.getByRole('option', { name: scenario.type })).toHaveCount(0)
        await page.getByRole('option', { name: deSettings.auditLogs.entityTypes[scenario.type as 'Customer' | 'Invoice'], exact: true }).click()
        await page.getByPlaceholder(deSettings.auditLogs.searchPlaceholder).first().fill(scenario.term)

        await expect.poll(() => requests.some((url) => url.searchParams.get('entityType') === scenario.type && url.searchParams.get('search') === scenario.term)).toBe(true)
        await expect(page.getByText(scenario.label, { exact: true }).first()).toBeVisible()
        await expect(page.getByText(deSettings.auditLogs.entityTypes[scenario.type as 'Customer' | 'Invoice'], { exact: true }).first()).toBeVisible()
        await expectNoPageScroll(page)
        await testInfo.attach(`audit-logs-type-select-search-${scenario.slug}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }

    test('AUT-2279: searching an invoice number lists its entries with the number as a link instead of the UUID', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests: URL[] = []
      const invoiceId = '8f1d2c3a-0b6e-4e7a-9a52-3c1f5d7e2b44'
      const matchRow: Row = { ...rows[0]!, id: 'audit-invoice-0007', entityId: invoiceId, entityLabel: 'RE-2026-0007' }
      await installApi(page, requests)
      await page.route(/\/api\/audit-logs\?.*/, (route) => {
        const url = new URL(route.request().url())
        requests.push(url)
        const match = (url.searchParams.get('search') ?? '').toLowerCase() === 're-2026-0007'
        return route.fulfill(json({ data: match ? [matchRow] : [], meta: { total: match ? 1 : 0, page: 1, limit: 20, totalPages: 1 } }))
      })
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await page.getByPlaceholder(deSettings.auditLogs.searchPlaceholder).first().fill('RE-2026-0007')
      const cell = page.getByTestId('audit-entity-cell').first()
      await expect(cell).toBeVisible()
      const link = cell.getByRole('link', { name: 'RE-2026-0007' })
      await expect(link).toHaveAttribute('href', `/sales/invoices/${invoiceId}`)
      await expect(cell).not.toContainText(invoiceId)
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-logs-invoice-number-link-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('AUT-1648: a removed member shows as a DELETE row for TenantMember with the acting admin', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const removedMemberId = 'member-removed-1'
      const deleteRow: Row = {
        ...rows[0]!,
        id: 'audit-member-delete',
        entityType: 'TenantMember',
        entityId: removedMemberId,
        action: 'DELETE',
        actorUserId: 'user-anna',
        actorName: 'Anna Huber',
        before: { id: removedMemberId, role: 'TECH', is_active: true },
        changedFields: [],
      }
      await installApi(page, [])
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [deleteRow], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      const entry = page.getByRole('button', { name: new RegExp(`DELETE ${deSettings.auditLogs.entityTypes.TenantMember} ${removedMemberId}`) }).first()
      await expect(entry).toBeVisible()
      await expect(page.getByText('Gelöscht').first()).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-logs-member-removed-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await entry.click()
      const sheet = page.getByRole('dialog', { name: deSettings.auditLogs.sheet.title })
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText(deSettings.auditLogs.entityTypes.TenantMember)
      await expect(sheet).toContainText(removedMemberId)
      await expect(sheet).toContainText('Anna Huber')
      await testInfo.attach(`audit-logs-member-removed-details-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('AUT-2669: the list shows the actor name resolved at read time, never an email', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const nameRow: Row = { ...rows[0]!, id: 'audit-actor-name', actorUserId: 'user-anna', actorName: 'Anna Huber', actorType: 'USER' }
      await installApi(page, [])
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [nameRow], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      const entry = page.getByRole('button', { name: /UPDATE/ }).first()
      await expect(entry).toBeVisible()
      await expectNoPageScroll(page)
      // The phone card lists only entity, status and time; the actor column exists on the table layout.
      if (width >= 768) {
        await expect(page.getByRole('row').filter({ hasText: 'Anna Huber' }).first()).toBeVisible()
        await expect(page.getByText(/anna@example\.test/)).toHaveCount(0)
        await testInfo.attach(`audit-logs-actor-name-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      }
      await entry.click()
      const sheet = page.getByRole('dialog', { name: deSettings.auditLogs.sheet.title })
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText(deSettings.auditLogs.sheet.actorName)
      await expect(sheet).toContainText('Anna Huber')
      await expect(page.getByText(/anna@example\.test/)).toHaveCount(0)
      await testInfo.attach(`audit-logs-actor-name-details-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('AUT-2921: an unlock entry names person, time, both dates, reason and legal entity', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const unlockRow: Row = {
        ...rows[0]!,
        id: 'audit-period-unlock',
        entityType: 'FinanceSettings',
        entityId: 'finance-settings-1',
        action: 'UPDATE',
        actorName: 'Anna Huber',
        actorType: 'USER',
        occurredAt: '2026-12-06T09:36:58.000Z',
        diff: {
          lock_date: { before: '2026-11-30T00:00:00.000Z', after: '2026-10-31T00:00:00.000Z' },
          unlock_reason: { before: null, after: 'Datum vertippt' },
          legal_entity_name: { before: null, after: 'Werkstatt GmbH' },
        },
        changedFields: ['legal_entity_name', 'lock_date', 'unlock_reason'],
      }
      await installApi(page, [])
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [unlockRow], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      await page.getByRole('button', { name: /UPDATE Finanzeinstellungen finance-settings-1/ }).first().click()
      const sheet = page.getByRole('dialog', { name: deSettings.auditLogs.sheet.title })
      for (const text of ['Anna Huber', '06.12.2026, 10:36', 'Datum vertippt', 'Werkstatt GmbH']) {
        await expect(sheet.getByText(text, { exact: true }).first()).toBeVisible()
      }
      // The table reads as calendar days; the raw data section below keeps the stored timestamps.
      await expect(sheet.getByRole('row', { name: /^Sperrdatum\s+30\.11\.2026\s+31\.10\.2026$/ })).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-logs-period-unlock-details-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('AUT-2195: a changed customer phone reads in business language, without raw names', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const phoneRow: Row = {
        ...rows[0]!,
        id: 'audit-customer-phone',
        entityType: 'Customer',
        entityId: 'cust-phone-1',
        action: 'UPDATE',
        actorType: 'USER',
        occurredAt: '2026-12-06T09:36:58.000Z',
        diff: {
          phone: { before: '+43 660 1111111', after: '+43 660 2222222' },
          phone_digits: { before: '436601111111', after: '436602222222' },
          updatedAt: { before: '2026-12-01T00:00:00.000Z', after: '2026-12-06T09:36:58.000Z' },
        },
        changedFields: ['phone', 'phone_digits', 'updatedAt'],
      }
      await installApi(page, [])
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
        route.fulfill(json({ data: [phoneRow], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings/audit-logs')

      const entry = page.getByRole('button', { name: /UPDATE Kunde cust-phone-1/ }).first()
      await expect(entry).toBeVisible()
      await expect(page.getByText('06.12.2026, 10:36').first()).toBeVisible()
      await expect(page.getByText('phone_digits')).toHaveCount(0)
      await expect(page.getByText('updatedAt')).toHaveCount(0)
      await testInfo.attach(`audit-logs-customer-phone-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await entry.click()
      const sheet = page.getByRole('dialog', { name: deSettings.auditLogs.sheet.title })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('cell', { name: 'Telefon' })).toBeVisible()
      await expect(sheet.getByRole('cell', { name: '+43 660 2222222' })).toBeVisible()
      await expect(sheet).toContainText('Benutzer')
      // Raw names and JSON only live inside the collapsed "Technisch" and "Rohdaten" sections.
      await expect(sheet.getByRole('cell', { name: 'phone_digits' })).toHaveCount(0)
      await expect(sheet.getByRole('cell', { name: 'updatedAt' })).toHaveCount(0)
      await expect(sheet.locator('pre')).toBeHidden()
      await expect(sheet.getByText('USER', { exact: true })).toHaveCount(0)
      await expect(sheet.getByText(deSettings.auditLogs.sheet.rawData)).toBeVisible()
      await testInfo.attach(`audit-logs-customer-phone-details-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    if (width !== 375) {
      test('a failed load shows a retry instead of a blank table', async ({ page }, testInfo) => {
        await installApi(page, [])
        await page.route(/\/api\/audit-logs(\?.*)?$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }))
        await new AutoCorePage(page, '').navigate('/settings/audit-logs')
  
        await expect(page.getByRole('button', { name: deCommon.dataTable.loading.retry }).first()).toBeVisible()
        await testInfo.attach(`audit-logs-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
}
