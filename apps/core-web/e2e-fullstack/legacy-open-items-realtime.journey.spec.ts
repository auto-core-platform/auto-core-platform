import { expect, test, type APIRequestContext } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { loadE2eFullstackFixture } from './fixture.ts'
import { apiBase, authHeaders } from './workshop-checkout-invoice.flow.support.ts'

/** AUT-2985: session B imports a new legacy open items snapshot; the list and the customer badge of session A follow. */
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const

const HEADERS = [
  'external_id',
  'document_external_id',
  'customer_external_id',
  'legal_entity_code',
  'site_code',
  'doc_type',
  'doc_no',
  'doc_date',
  'due_date',
  'currency',
  'original_amount',
  'remaining_amount',
  'balance_as_of',
  'instalments',
  'legal_hold',
]

type Fixture = ReturnType<typeof loadE2eFullstackFixture>
type Source = { key: string; legalEntity: string; customer: string }

function day(offset: number) {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
}

/** Dry-run and apply over the API, as the admin's window does it. */
async function importCsv(request: APIRequestContext, fixture: Fixture, source: Source, entityType: string, rows: string[][]) {
  const headers = authHeaders(fixture)
  const [columns] = rows
  const uploaded = await request.post(`${apiBase()}/imports`, {
    headers,
    multipart: {
      entityType,
      sourceSystem: source.key,
      mapping: JSON.stringify(Object.fromEntries(columns!.map((column) => [column, column]))),
      file: { name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.map((row) => row.join(';')).join('\n'), 'utf8') },
    },
  })
  expect(uploaded.ok(), await uploaded.text()).toBeTruthy()
  const job = (await uploaded.json()) as { id: string }
  // Every viewport imports under its own source into the one legal entity, which replaces the other source's items.
  const confirmed = entityType === 'LEGACY_OPEN_ITEM' ? { data: { accept_snapshot_replacement: true } } : {}
  const applied = await request.post(`${apiBase()}/imports/${job.id}/apply`, { headers, ...confirmed })
  expect(applied.ok(), await applied.text()).toBeTruthy()
  await expect
    .poll(async () => ((await (await request.get(`${apiBase()}/imports/${job.id}`, { headers })).json()) as { status: string }).status)
    .toBe('APPLIED')
}

/** A new import source with one customer of its own, found again by the returned name. */
async function seedSource(request: APIRequestContext, fixture: Fixture, stamp: string) {
  const headers = authHeaders(fixture)
  const source = { key: `aut2985-${stamp}`, customer: `Saldo ${stamp} GmbH` }
  const created = await request.post(`${apiBase()}/imports/sources`, { headers, data: { key: source.key, label: source.key } })
  expect(created.ok(), await created.text()).toBeTruthy()
  const entities = (await (await request.get(`${apiBase()}/legal-entities`, { headers })).json()) as { name: string }[]
  const full = { ...source, legalEntity: entities[0]!.name }
  await importCsv(request, fixture, full, 'CUSTOMER', [
    ['external_id', 'type', 'company_name'],
    ['C001', 'COMPANY', full.customer],
  ])
  const found = (await (
    await request.get(`${apiBase()}/customers?search=${encodeURIComponent(full.customer)}`, { headers })
  ).json()) as { data: { id: string }[] }
  return { ...full, customerId: found.data[0]!.id }
}

/** One open item with `amount` as the whole balance of the snapshot of `asOf`. */
function publishSnapshot(request: APIRequestContext, fixture: Fixture, source: Source, amount: string, asOf: string) {
  return importCsv(request, fixture, source, 'LEGACY_OPEN_ITEM', [
    HEADERS,
    ['OI001', '', 'C001', source.legalEntity, '', 'INVOICE', 'OLD-2985', day(-60), day(30), 'EUR', amount, amount, asOf, '[]', 'false'],
  ])
}

test.describe('Legacy open items follow a new snapshot (AUT-2985)', () => {
  for (const viewport of VIEWPORTS) {
    test(`the open list and the customer badge show the new sum without a reload (${viewport.name} px)`, async ({
      browser,
      request,
    }, testInfo) => {
      const fixture = loadE2eFullstackFixture()
      const source = await seedSource(request, fixture, `${viewport.name}-${Date.now()}`)
      await publishSnapshot(request, fixture, source, '500.00', day(-1))
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      try {
        const list = await context.newPage()
        const customer = await context.newPage()
        await list.goto('/finance/legacy-open-items')
        const total = list.getByTestId('legacy-open-items-total')
        await expect(total).toContainText('500,00')
        await customer.goto(`/customers/${source.customerId}`)
        const badge = customer.getByTestId('legacy-open-items-badge')
        await expect(badge).toContainText('500,00')
        for (const page of [list, customer]) {
          await page.evaluate(() => {
            ;(window as unknown as { __noReload?: boolean }).__noReload = true
          })
        }

        await publishSnapshot(request, fixture, source, '1200.00', day(-1))

        const noticeStart = deFinance.legacyOpenItems.snapshotLoaded.split('{{date}}')[0]!.trim()
        for (const [page, shown, name] of [
          [list, total, 'list'],
          [customer, badge, 'customer-badge'],
        ] as const) {
          await page.bringToFront()
          await expect(shown).toContainText('1.200,00')
          const notice = page.locator('[data-sonner-toast]').filter({ hasText: noticeStart })
          await expect(notice).toHaveCount(1)
          await expect(notice).toHaveCSS('opacity', '1')
          expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
          await testInfo.attach(`legacy-open-items-${name}-live-de-${viewport.name}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
        }
      } finally {
        await context.close()
      }
    })
  }
})
