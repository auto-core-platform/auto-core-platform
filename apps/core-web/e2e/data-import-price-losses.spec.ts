import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { trackFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings, createMockVendor } from './utils/mock-factories'
import { DE_COMMON } from './helpers/de-settings'

/** AUT-3488: a price list warns about loss prices and applies them only after a confirmation. */
const JOB_ID = 'job-3488'
const VENDOR_ID = 'vendor-3488'
const de = deSettings.dataImport
const en = enSettings.dataImport

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/** The field each warning names, as the API sends it; the row appends its label. */
const WARNING_FIELDS = {
  IMPORT_PRICE_NO_MARKUP: 'retail_price',
  IMPORT_PRICE_BELOW_COST: 'retail_price',
  IMPORT_ZERO_COST: 'cost_price',
  IMPORT_EAN_EXCEL_NOTATION: 'ean',
  IMPORT_RRP_UNREADABLE: 'rrp',
  IMPORT_UNKNOWN_BRAND: 'brand',
} as const

type WarningCode = keyof typeof WARNING_FIELDS

const lossRow = (rowNo: number, article: string, check: string | null, codes: WarningCode[]) => ({
  row_no: rowNo,
  external_id: article,
  action: 'UPDATE',
  entity_id: null,
  errors: [],
  warnings: codes.map((code) => ({ code, message: code, field: WARNING_FIELDS[code] })),
  normalized: { price_check: check },
})

const LOSS_ROWS = [
  lossRow(1, 'LOSS-NEW', 'NO_MARKUP', ['IMPORT_PRICE_NO_MARKUP']),
  lossRow(2, 'LOSS-OLD', 'BELOW_COST', ['IMPORT_PRICE_BELOW_COST']),
  lossRow(3, 'LOSS-ZERO', 'NO_MARKUP', ['IMPORT_ZERO_COST', 'IMPORT_PRICE_NO_MARKUP']),
  lossRow(4, 'LOSS-TEXT', null, [
    'IMPORT_EAN_EXCEL_NOTATION',
    'IMPORT_RRP_UNREADABLE',
    'IMPORT_UNKNOWN_BRAND',
  ]),
]

/** The upload of each price import: its CSV columns by wizard field. */
const IMPORTS = {
  SUPPLIER_PRICE_LIST: {
    query: `entity=SUPPLIER_PRICE_LIST&vendorId=${VENDOR_ID}`,
    options: { vendor_id: VENDOR_ID },
    mapping: {
      supplier_article_no: 'Lieferanten-Artikelnummer',
      description: 'Beschreibung',
      cost_price: 'Einkaufspreis',
    },
    line: 'LOSS-NEW;Teil;12,50',
  },
  PART: {
    query: 'entity=PART',
    options: {},
    mapping: {
      external_id: 'Teile-Nr',
      sku: 'Artikelnummer',
      name: 'Bezeichnung',
      unit: 'Einheit',
      cost_price: 'Einkaufspreis',
      retail_price: 'Verkaufspreis',
    },
    line: 'P-1;LOSS-OLD;Teil;pcs;12,50;10,00',
  },
}

type OpenOptions = {
  rows?: typeof LOSS_ROWS
  locale?: 'de' | 'en'
  entityType?: keyof typeof IMPORTS
}

async function openDryRun(page: Page, options: OpenOptions = {}) {
  const entityType = options.entityType ?? 'SUPPLIER_PRICE_LIST'
  const upload = IMPORTS[entityType]
  const rows = options.rows ?? LOSS_ROWS
  const copy = options.locale === 'en' ? en : de
  const count = (check: string) => rows.filter((row) => row.normalized.price_check === check).length
  const job = {
    id: JOB_ID,
    entity_type: entityType,
    source_system: 'supplier',
    file_name: 'preisliste.csv',
    file_sha256: 'sha-3488',
    status: 'DRY_RUN_DONE',
    mapping: upload.mapping,
    options: upload.options,
    totals: {
      rows: rows.length,
      create: 0,
      update: rows.length,
      skip: 0,
      error: 0,
      price_below_cost: count('BELOW_COST'),
      price_no_markup: count('NO_MARKUP'),
    },
    created_by: null,
    created_at: new Date().toISOString(),
    applied_at: null,
  }
  const applyBodies: Array<Record<string, unknown>> = []
  const route = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body)))

  await route('/api/finance/settings', createMockFinanceSettings())
  await route('/api/finance/revenue-groups', [])
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Teile Beispiel GmbH' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors?*'), (r) =>
    r.fulfill(json({ data: [vendor], meta: { page: 1, pageSize: 100, totalCount: 1, pageCount: 1, hasMore: false } })),
  )
  await route('/api/imports/sources', {
    data: [
      {
        id: 'source-supplier',
        key: 'supplier',
        label: 'supplier',
        is_default: true,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  })
  await route(`/api/imports/templates/${entityType}`, {
    entity_type: entityType,
    fields: [],
    csv: `${Object.values(upload.mapping).join(';')}\n`,
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/mapping-profiles?*'), (r) =>
    r.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (r) =>
    r.request().method() === 'POST' ? r.fulfill(json(job, 201)) : r.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${JOB_ID}/rows`), (r) => {
    const filter = new URL(r.request().url()).searchParams.get('priceCheck')
    const data = filter ? rows.filter((row) => row.normalized.price_check === filter) : rows
    return r.fulfill(json({ data, meta: { total: data.length, page: 1, limit: 200 } }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${JOB_ID}/apply`), (r) => {
    const body = (r.request().postDataJSON() ?? {}) as Record<string, unknown>
    applyBodies.push(body)
    const confirmedRows = (body.accepted_loss_row_numbers ?? []) as number[]
    const open = rows.filter((row) => row.normalized.price_check && !confirmedRows.includes(row.row_no))
    return body.accept_all_price_losses === true || open.length === 0
      ? r.fulfill(json({ ...job, status: 'APPLIED', applied_at: new Date().toISOString() }))
      : r.fulfill(json({ code: 'IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE', message: 'confirm' }, 400))
  })

  if (options.locale === 'en') {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  }
  await page.goto(`/settings/data-import?${upload.query}`)
  await page.getByRole('button', { name: copy.source.continue }).first().click()
  await page.setInputFiles('#import-file', {
    name: 'preisliste.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`${Object.values(upload.mapping).join(';')}\n${upload.line}\n`, 'utf8'),
  })
  await page.getByRole('button', { name: copy.upload.continue }).click()
  await page.getByRole('button', { name: copy.mapping.runDryRun }).click()
  await expect(page.getByRole('heading', { name: copy.dryRun.title })).toBeVisible()
  await expect(page.getByText(copy.dryRun.stale.title)).toHaveCount(0)
  return { applyBodies }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const confirmLabel = (count: number) =>
  de.dryRun.priceLosses.accept_other.replace('{{count}}', String(count))

test.describe('AUT-3488 price list loss rows', () => {
  test('WHEN the dry run has loss prices and unreadable values THEN each row says why (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const flowErrors = trackFlowErrors(page)
    await openDryRun(page)

    const labels: Record<string, string> = deEnums.importField.supplierPriceList
    for (const [code, field] of Object.entries(WARNING_FIELDS)) {
      const text = `${deErrors.codes[code as WarningCode]} (${labels[field]})`
      await expect(page.getByText(text, { exact: false }).first()).toBeVisible()
    }
    await expect(page.getByText('importField.')).toHaveCount(0)
    await page.getByRole('cell', { name: 'LOSS-TEXT' }).scrollIntoViewIfNeeded()
    await testInfo.attach('data-import-price-warnings-de-1280', {
      body: await page.getByRole('table').screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  for (const filter of [
    { key: 'belowCost', shown: ['LOSS-OLD'], hidden: 'LOSS-NEW', shot: 'below-cost' },
    { key: 'noMarkup', shown: ['LOSS-NEW', 'LOSS-ZERO'], hidden: 'LOSS-OLD', shot: 'no-markup' },
  ] as const) {
    const name = de.dryRun.filter[filter.key]
    test(`WHEN the row filter is ${name} THEN only those rows remain (375)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 800 })
      await openDryRun(page)

      await page.getByLabel(de.dryRun.rowFilter).click()
      await page.getByRole('option', { name }).click()

      await expect(page.getByRole('cell', { name: filter.hidden })).toHaveCount(0)
      for (const article of filter.shown) {
        await expect(page.getByRole('cell', { name: article })).toBeVisible()
      }
      await page.getByRole('table').scrollIntoViewIfNeeded()
      await shot(page, testInfo, `data-import-price-filter-${filter.shot}-de-375`)
    })
  }

  test('WHEN a part import prices a part below cost THEN it warns, filters and applies after confirming (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const flowErrors = trackFlowErrors(page)
    const rows = [lossRow(1, 'LOSS-OLD', 'BELOW_COST', ['IMPORT_PRICE_BELOW_COST']), lossRow(2, 'CLEAN', null, [])]
    const { applyBodies } = await openDryRun(page, { entityType: 'PART', rows })

    const warning = `${deErrors.codes.IMPORT_PRICE_BELOW_COST} (${deEnums.importField.part.retail_price})`
    await expect(page.getByText(warning, { exact: false })).toBeVisible()
    await page.getByLabel(de.dryRun.rowFilter).click()
    await page.getByRole('option', { name: de.dryRun.filter.belowCost }).click()
    await expect(page.getByRole('cell', { name: 'CLEAN' })).toHaveCount(0)
    await page.getByRole('checkbox', { name: de.dryRun.priceLosses.accept_one.replace('{{count}}', '1') }).click()
    await shot(page, testInfo, 'data-import-price-loss-part-de-1280')
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])

    await page.getByRole('button', { name: de.dryRun.applyImport }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: de.confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).toMatchObject({ accept_all_price_losses: true })
  })

  test('WHEN loss rows are not confirmed THEN applying is refused, and confirming them applies (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { applyBodies } = await openDryRun(page)
    const apply = page.getByRole('button', { name: de.dryRun.applyImport })
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: de.confirm.confirm })

    await apply.click()
    await expect(
      page.getByRole('alertdialog').getByText(
        de.confirm.priceLosses.replace('{{confirmed}}', '0').replace('{{total}}', '3'),
      ),
    ).toBeVisible()
    await confirm.click()
    await expect(page.getByText(deErrors.codes.IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE)).toBeVisible()
    await page.getByRole('alertdialog').getByRole('button', { name: DE_COMMON.actions.cancel }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await shot(page, testInfo, 'data-import-price-loss-refused-de-375')
    await expect(page.getByText(deErrors.codes.IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE)).toHaveCount(0, {
      timeout: 10_000,
    })

    const checkbox = page.getByRole('checkbox', { name: confirmLabel(3) })
    const box = await page.locator('label', { has: checkbox }).boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    await checkbox.click()
    await expect(checkbox).toBeChecked()
    await checkbox.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'data-import-price-loss-confirmed-de-375')

    await apply.click()
    await confirm.click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).toMatchObject({ accept_all_price_losses: true })
  })

  test('WHEN each loss row is confirmed on its own THEN the import applies (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { applyBodies } = await openDryRun(page)

    const boxes = page.getByRole('checkbox', { name: de.dryRun.priceLosses.acceptRow })
    await expect(boxes).toHaveCount(3)
    for (const box of await boxes.all()) await box.click()
    await expect(
      page.getByText(de.dryRun.priceLosses.acceptedRows.replace('{{rows}}', '3')),
    ).toBeVisible()
    await boxes.last().scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'data-import-price-loss-rows-confirmed-de-1280')

    await page.getByRole('button', { name: de.dryRun.applyImport }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: de.confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).toMatchObject({ accepted_loss_row_numbers: [1, 2, 3] })
  })

  test('WHEN no row loses money THEN no confirmation is asked (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openDryRun(page, { rows: [lossRow(1, 'CLEAN', null, [])] })

    await expect(page.locator('#step4-accept-price-losses')).toHaveCount(0)
    await page.getByRole('button', { name: de.dryRun.applyImport }).scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'data-import-price-loss-none-de-375')
  })

  test('WHEN the locale is English THEN warnings and confirmation are English (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDryRun(page, { locale: 'en' })

    await expect(page.getByText(en.dryRun.priceLosses.accept_other.replace('{{count}}', '3'))).toBeVisible()
    await expect(page.getByText(en.dryRun.filter.belowCost, { exact: true })).toBeVisible()
    const belowCost = `${enErrors.codes.IMPORT_PRICE_BELOW_COST} (${enEnums.importField.supplierPriceList.retail_price})`
    await expect(page.getByText(belowCost, { exact: false })).toBeVisible()
    await page.getByText(en.dryRun.priceLosses.accept_other.replace('{{count}}', '3')).scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'data-import-price-loss-en-1280')
  })
})
