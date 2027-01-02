import { createHash } from 'node:crypto'
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_COMMON, DE_SETTINGS } from './helpers/de-settings'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'
import { captureDocScreenshot } from './utils/doc-screenshot'
import { trackFlowErrors } from './helpers/flow-errors'
import { heightOf } from './utils/height-of'

type ImportJobMock = {
  id: string
  entity_type: 'CUSTOMER' | 'VEHICLE' | 'LEGACY_OPEN_ITEM' | 'VENDOR' | 'STOCK_OPENING_BALANCE'
  source_system: string
  file_name: string
  file_sha256: string
  status: 'DRY_RUN_DONE' | 'APPLYING' | 'APPLIED' | 'FAILED'
  mapping: Record<string, string>
  options: Record<string, unknown>
  totals: {
    rows: number
    create: number
    update: number
    skip: number
    error: number
    stock_value?: { total: string; control: string | null; difference: string | null }
  }
  created_by: string | null
  created_at: string
  applied_at: string | null
  written?: { create: number; update: number } | null
  undoable?: boolean
}

function createMockImportJob(overrides: Partial<ImportJobMock> = {}): ImportJobMock {
  return {
    id: 'import-job-1',
    entity_type: 'CUSTOMER',
    source_system: 'incadea',
    file_name: 'customers.csv',
    file_sha256: 'sha-mock',
    status: 'DRY_RUN_DONE',
    mapping: { external_id: 'Kunden-Nr', last_name: 'Nachname' },
    options: {},
    totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 },
    created_by: null,
    created_at: '2026-10-02T12:00:00.000Z',
    applied_at: null,
    ...overrides,
  }
}

async function installSettingsShellMocks(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockFinanceSettings()),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    })
  })
}

test('AUT-1037: import history shows its empty message only after a successful empty load', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await installSettingsShellMocks(page)
  await installImportMocks(page, {})
  const history = DE_SETTINGS.dataImport.history
  let result: 'empty' | 'populated' | 'error' = 'empty'
  const jobsRoute = AutoCorePage.apiRouteMatcher('/api/imports')
  await page.route(jobsRoute, (route) => {
    if (result === 'error') return route.fulfill({ status: 500, json: {} })
    const data = result === 'populated' ? [createMockImportJob()] : []
    return route.fulfill({ json: { data, meta: { total: data.length, page: 1, limit: 20 } } })
  })

  const openHistory = async () => {
    await page.goto('/settings/data-import')
    await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.history }).click()
  }
  await openHistory()
  const empty = page.getByText(history.empty, { exact: true })
  await expect(empty).toBeInViewport({ ratio: 1 })
  await testInfo.attach('import-history-empty-375', { body: await page.screenshot(), contentType: 'image/png' })

  result = 'populated'
  await openHistory()
  await expect(page.getByText('customers.csv', { exact: true })).toBeInViewport({ ratio: 1 })
  await expect(empty).toHaveCount(0)
  await testInfo.attach('import-history-populated-375', { body: await page.screenshot(), contentType: 'image/png' })

  result = 'error'
  await openHistory()
  await expect(page.getByText(history.loadFailed, { exact: true })).toBeInViewport({ ratio: 1, timeout: 15_000 })
  await expect(empty).toHaveCount(0)
  await expect(page.getByText(DE_COMMON.dataTable.noResults, { exact: true })).toHaveCount(0)
  await testInfo.attach('import-history-load-failed-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-2966: open-item import with an error row shows Nicht übernommen, the reason, and the published run of each legal entity is current (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await installSettingsShellMocks(page)
  await installImportMocks(page, {})
  const history = DE_SETTINGS.dataImport.history
  const openItemJob = (id: string, error: number, isCurrent: boolean, createdAt: string) => ({
    ...createMockImportJob({
      id,
      entity_type: 'LEGACY_OPEN_ITEM',
      file_name: `${id}.csv`,
      status: 'APPLIED',
      totals: { rows: 3, create: 2, update: 0, skip: 0, error },
      created_at: createdAt,
      applied_at: createdAt,
    }),
    is_current_snapshot: isCurrent,
    undoable: false,
    cancellable: false,
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (route) => {
    const data = [
      openItemJob('stand-mit-fehler', 1, false, '2026-10-04T12:00:00.000Z'),
      openItemJob('stand-rechtstraeger-zwei', 0, true, '2026-10-03T12:00:00.000Z'),
      openItemJob('stand-rechtstraeger-eins', 0, true, '2026-10-02T12:00:00.000Z'),
      openItemJob('stand-alt', 0, false, '2026-10-01T12:00:00.000Z'),
    ]
    return route.fulfill({ json: { data, meta: { total: data.length, page: 1, limit: 20 } } })
  })

  await page.goto('/settings/data-import')
  await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.history }).click()
  await expect(page.getByText(history.notApplied, { exact: true })).toBeVisible()
  await expect(page.getByTestId('import-not-applied-reason')).toHaveText(
    DE_SETTINGS.dataImport.dryRun.snapshotBlocked.reason,
  )
  await expect(page.getByText(history.currentSnapshot, { exact: true })).toHaveCount(2)
  await testInfo.attach('open-item-history-not-applied-current-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('AUT-3477: undoing a vehicle import with holders removes all, a hand-added party leaves 2 open (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { consoleErrors } = trackFlowErrors(page)
  const failedImportCalls: string[] = []
  page.on('response', (response) => {
    if (response.url().includes('/api/imports') && response.status() >= 400) {
      failedImportCalls.push(`${response.status()} ${response.url()}`)
    }
  })
  await installSettingsShellMocks(page)
  await installImportMocks(page, {})
  const { history, undo } = DE_SETTINGS.dataImport
  let blocked = 0
  await page.route(/\/api\/imports\/mapping-profiles/, (route) => route.fulfill({ json: { data: [] } }))
  let undone = false

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (route) => {
    const status = !undone ? 'APPLIED' : blocked > 0 ? 'PARTIALLY_UNDONE' : 'UNDONE'
    const job = {
      ...createMockImportJob({ entity_type: 'VEHICLE', file_name: 'fahrzeuge.csv', status: 'APPLIED' }),
      status,
      totals: { rows: 3, create: 3, update: 0, skip: 0, error: 0 },
      undoable: status !== 'UNDONE',
      cancellable: false,
      ...(status === 'PARTIALLY_UNDONE' ? { undo_open: blocked } : {}),
    }
    return route.fulfill({ json: { data: [job], meta: { total: 1, page: 1, limit: 20 } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/undo/preview'), (route) => {
    const rows = [1, 2, 3].map((rowNumber) => ({
      rowNumber,
      entityType: 'VEHICLE',
      entityId: `vehicle-${rowNumber}`,
      action: 'CREATE',
      displayName: `Honda Accord ${rowNumber}`,
      status: rowNumber <= blocked ? 'BLOCKED' : 'ELIGIBLE',
      ...(rowNumber <= blocked ? { reason: 'DOWNSTREAM_VEHICLE_PARTY' } : {}),
    }))
    return route.fulfill({
      json: {
        jobId: 'import-job-1',
        status: 'ELIGIBLE',
        canUndo: true,
        counts: { total: 3, toDelete: 3 - blocked, toRestore: 0, conflicts: 0, blocked },
        deletions: rows.slice(blocked),
        restorations: [],
        conflicts: [],
        blocked: rows.slice(0, blocked),
      },
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/undo'), (route) => {
    undone = true
    return route.fulfill({
      json: {
        ...createMockImportJob({ entity_type: 'VEHICLE' }),
        status: blocked > 0 ? 'PARTIALLY_UNDONE' : 'UNDONE',
        options: { undo: { blocked } },
      },
    })
  })

  const openUndoDialog = async () => {
    undone = false
    await page.goto('/settings/data-import')
    await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.history }).click()
    await page.getByRole('button', { name: DE_COMMON.dataTable.rowActionsFor.replace(
        '{{name}}',
        history.rowAria.replace('{{file}}', 'fahrzeuge.csv'),
      ) }).click()
    await page.getByRole('menuitem', { name: history.actions.undo }).click()
    await expect(page.getByTestId('undo-confirm-input')).toBeVisible()
  }
  const submitUndo = async () => {
    await page.getByTestId('undo-confirm-input').fill(undo.confirmation.keyword)
    await page.getByTestId('undo-submit-button').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }

  await openUndoDialog()
  await expect(page.getByTestId('undo-blocked-section-toggle')).toHaveCount(0)
  await testInfo.attach('import-undo-vehicle-holders-preview-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await submitUndo()
  await expect(page.getByText(deEnums.status.UNDONE, { exact: true })).toBeVisible()
  await testInfo.attach('import-undo-vehicle-holders-undone-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  blocked = 2
  await openUndoDialog()
  await page.getByTestId('undo-blocked-section-toggle').click()
  await expect(page.getByText(undo.blockedSection.reasons.DOWNSTREAM_VEHICLE_PARTY).first()).toBeVisible()
  await testInfo.attach('import-undo-manual-party-blocked-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await submitUndo()
  await expect(
    page.getByText(history.partiallyUndone.replace('{{open}}', '2'), { exact: true }),
  ).toBeVisible()
  await testInfo.attach('import-history-partially-undone-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(consoleErrors).toEqual([])
  expect(failedImportCalls).toEqual([])
})

async function installImportMocks(
  page: Page,
  options: {
    job?: ImportJobMock
    rows?: Array<{
      row_no: number
      external_id: string | null
      action: string
      entity_id: string | null
      errors: Array<{ code: string; field?: string; message: string }>
      warnings: Array<{ code: string; message: string; field?: string; params?: Record<string, string> }>
      normalized?: Record<string, unknown> | null
    }>
    onApply?: () => void
  },
) {
  const job = options.job ?? createMockImportJob()

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { entity_type: 'CUSTOMER', wizard: true, required_fields: ['external_id'] },
          {
            entity_type: 'VEHICLE_PARTY',
            wizard: false,
            required_fields: ['external_id', 'vehicle_external_id', 'customer_external_id', 'role'],
          },
        ],
      }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/sources'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'source-incadea',
            key: 'incadea',
            label: 'incadea',
            is_default: true,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        ],
      }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/CUSTOMER'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entity_type: 'CUSTOMER',
        fields: [{ key: 'external_id', label_de: 'Kunden-Nr', required: true }],
        csv: 'Kunden-Nr;Nachname\n',
      }),
    })
  })

  await page.route(
    AutoCorePage.apiRouteMatcher('/api/imports/templates/CUSTOMER/csv'),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/csv',
        body: 'Kunden-Nr;Nachname\n',
      })
    },
  )

  await page.route(
    AutoCorePage.apiRouteMatcher('/api/imports/mapping-profiles?*'),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      })
    },
  )

  let applyCount = 0
  let uploadBody: Buffer | null = null
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    uploadBody = route.request().postDataBuffer()
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(job),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/rows`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: options.rows ?? [
          {
            row_no: 1,
            external_id: '100',
            action: 'CREATE',
            entity_id: null,
            errors: [],
            warnings: [],
          },
          {
            row_no: 2,
            external_id: '101',
            action: 'ERROR',
            entity_id: null,
            errors: [{ code: 'IMPORT_EXTERNAL_ID_REQUIRED', field: 'external_id', message: 'Invalid row' }],
            warnings: [],
          },
        ],
        meta: { total: options.rows?.length ?? 2, page: 1, limit: 200 },
      }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/errors.csv`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/csv',
      body: 'row_no;external_id;errors\n2;101;Invalid row\n',
    })
  })

  let jobGets = 0
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}`), async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    jobGets += 1
    const status = jobGets >= 2 ? 'APPLIED' : 'APPLYING'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...job,
        status,
        stalled: false,
        progress:
          status === 'APPLYING'
            ? { phase: 'apply', processed_rows: 1, total_rows: 2, eta_seconds: null }
            : null,
        applied_at: status === 'APPLIED' ? '2026-10-02T12:05:00.000Z' : null,
      }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/apply`), async (route) => {
    applyCount += 1
    options.onApply?.()
    await route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        ...job,
        status: 'APPLYING',
        stalled: false,
        progress: { phase: 'apply', processed_rows: 0, total_rows: 2, eta_seconds: null },
      }),
    })
  })

  return { getApplyCount: () => applyCount, getUploadBody: () => uploadBody }
}

const AUT3481_TEMPLATES = {
  PART: 'Teile-Nr;Artikelnummer;Bezeichnung;Einheit;Einkaufspreis;Verkaufspreis',
  VENDOR: 'Lieferanten-Nr;Name;Kontonummer;Land;Unterstützte Marken',
  TYRE_SET:
    'Reifensatz-Nr;Kunden-Nr;Standort-Code;Bezeichnung;Saison;Anzahl;Felgentyp;Profiltiefe VL;DOT VL;Lagerstatus;Eingelagert seit',
} as const

test('AUT-3481: the source step lists the allowed German values per data type and maps a German tyre file (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const flowErrors = trackFlowErrors(page)
  const failedImportCalls: string[] = []
  page.on('response', (res) => {
    if (res.url().includes('/api/imports') && res.status() >= 400) failedImportCalls.push(`${res.status()} ${res.url()}`)
  })
  await installSettingsShellMocks(page)
  await installImportMocks(page, {})
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
    route.fulfill({
      json: { data: Object.keys(AUT3481_TEMPLATES).map((entity_type) => ({ entity_type, wizard: true, required_fields: [] })) },
    }),
  )
  for (const [entity, header] of Object.entries(AUT3481_TEMPLATES)) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/templates/${entity}`), (route) =>
      route.fulfill({
        json: {
          entity_type: entity,
          fields: header.split(';').map((label) => ({ key: label, label_de: label, required: false })),
          csv: `${header}\n`,
        },
      }),
    )
  }

  await page.route(/\/api\/imports\/mapping-profiles\?/, (route) => route.fulfill({ json: { data: [] } }))

  const source = DE_SETTINGS.dataImport.source
  const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
  await corePage.navigate('/settings/data-import')
  const entitySelect = page.getByRole('combobox', { name: source.entityLabel })
  const hint = page.getByRole('button', { name: source.templateFieldsInfo })
  const names = { PART: 'part', VENDOR: 'vendor', TYRE_SET: 'tyre-set' } as const

  for (const entity of ['PART', 'VENDOR', 'TYRE_SET'] as const) {
    await entitySelect.click()
    await page.getByRole('option', { name: deEnums.importEntityType[entity] }).click()
    await hint.click()
    const allowed = page.getByText(source.allowedValues[entity], { exact: true })
    await expect(allowed).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`import-source-allowed-values-${names[entity]}-de-375`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(allowed).toBeHidden()
  }

  await page.getByRole('button', { name: source.continue }).first().click()
  await page.setInputFiles('#import-file', {
    name: 'reifen.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`${AUT3481_TEMPLATES.TYRE_SET}\nR-1;K-1;MAIN;Winterräder;Winter;4;Alu;6,5;1024;Eingelagert;10.04.2026\n`, 'utf8'),
  })
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
  const treadColumn = page.getByText('Profiltiefe VL', { exact: true }).first()
  await treadColumn.scrollIntoViewIfNeeded()
  await expect(treadColumn).toBeVisible()
  await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun })).toBeEnabled()
  await testInfo.attach('import-mapping-german-tyre-file-de-375', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  expect(flowErrors.consoleErrors).toEqual([])
  expect(failedImportCalls).toEqual([])
})

const OPEN_ITEM_HEADER =
  'Posten-Nr;Beleg-Nr;Kunden-Nr;Gesellschaft;Standort-Code;Belegart;Belegnummer;Belegdatum;Fälligkeit;Währung;Ursprungsbetrag;Restbetrag;Stichtag;Raten (JSON);Aufbewahrungssperre'

async function attachShot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const OPEN_ITEM_KEYS = [
  'external_id', 'document_external_id', 'customer_external_id', 'legal_entity_code', 'site_code', 'doc_type', 'doc_no',
  'doc_date', 'due_date', 'currency', 'original_amount', 'remaining_amount', 'balance_as_of', 'instalments', 'legal_hold',
]

test('AUT-2967: an admin imports a German open-item file through the wizard; an ambiguous amount blocks it (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const flowErrors = trackFlowErrors(page)
  const { source, upload, mapping, dryRun, confirm, result } = DE_SETTINGS.dataImport
  await installSettingsShellMocks(page)

  const runImport = async (error: number, amount: string) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await installSettingsShellMocks(page)
    const csv = Buffer.from(
      `${OPEN_ITEM_HEADER}\nOP-1;;K-1001;Muster GmbH;;Rechnung;RE-815;15.03.2026;;EUR;${amount};${amount};30.06.2026;;\n`,
      'utf8',
    )
    const columns = OPEN_ITEM_HEADER.split(';')
    const mocks = await installImportMocks(page, {
      job: createMockImportJob({
        entity_type: 'LEGACY_OPEN_ITEM',
        file_name: 'offene-posten.csv',
        file_sha256: createHash('sha256').update(csv).digest('hex'),
        // Columns the wizard must map on its own; an empty cell list means no due date or instalments.
        mapping: Object.fromEntries(
          OPEN_ITEM_KEYS.map((key, index) => [key, columns[index]]),
        ),
        totals: { rows: 1, create: 1 - error, update: 0, skip: 0, error },
      }),
      rows: [
        {
          row_no: 2,
          external_id: 'OP-1',
          action: error ? 'ERROR' : 'CREATE',
          entity_id: null,
          errors: error ? [{ code: 'IMPORT_VALUE_INVALID', field: 'remaining_amount', message: 'Invalid' }] : [],
          warnings: [],
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
      route.fulfill({ json: { data: [{ entity_type: 'LEGACY_OPEN_ITEM', wizard: true, required_fields: [] }] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/LEGACY_OPEN_ITEM'), (route) =>
      route.fulfill({
        json: {
          entity_type: 'LEGACY_OPEN_ITEM',
          fields: OPEN_ITEM_HEADER.split(';').map((label) => ({ key: label, label_de: label, required: false })),
          csv: `${OPEN_ITEM_HEADER}\n`,
        },
      }),
    )
    await page.goto('/settings/data-import?entity=LEGACY_OPEN_ITEM')
    await expect(page.getByRole('combobox', { name: source.entityLabel })).toHaveText(
      deEnums.importEntityType.LEGACY_OPEN_ITEM,
    )
    await expect(page.getByRole('button', { name: source.downloadTemplate })).toBeVisible()
    if (!error) await attachShot(page, testInfo, 'open-item-import-source-de-375')
    await page.getByRole('button', { name: source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'offene-posten.csv',
      mimeType: 'text/csv',
      buffer: csv,
    })
    await page.getByRole('button', { name: upload.continue }).click()
    await expect(page.getByRole('button', { name: mapping.runDryRun })).toBeEnabled()
    if (!error) await attachShot(page, testInfo, 'open-item-import-mapping-de-375')
    await page.getByRole('button', { name: mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: dryRun.title })).toBeVisible()
    return mocks
  }

  await runImport(1, '1.234')
  await expect(page.getByRole('button', { name: dryRun.applyImport })).toBeDisabled()
  const rowError = page.getByRole('cell', { name: /Restbetrag/ })
  await rowError.scrollIntoViewIfNeeded()
  await expect(rowError).toBeVisible()
  await attachShot(page, testInfo, 'open-item-import-ambiguous-amount-de-375')

  const { getApplyCount, getUploadBody } = await runImport(0, '1.234,56')
  expect(getUploadBody()?.toString('utf8')).toContain('"remaining_amount":"Restbetrag"')
  await attachShot(page, testInfo, 'open-item-import-dry-run-de-375')
  await page.getByRole('button', { name: dryRun.applyImport }).click()
  await page.getByRole('button', { name: confirm.confirm }).click()
  await expect(page.getByRole('heading', { name: result.title })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/Status: APPLIED/)).toBeVisible()
  expect(getApplyCount()).toBe(1)
  await page.getByText(/Status: APPLIED/).scrollIntoViewIfNeeded()
  await attachShot(page, testInfo, 'open-item-import-applied-de-375')
  expect(flowErrors.consoleErrors).toEqual([])
})

const STOCK_OPENING_COLUMNS = {
  external_id: 'Bestandszeile-Nr',
  part_external_id: 'Teile-Nr',
  site_code: 'Standort-Code',
  bin_code: 'Lagerplatz-Code',
  quantity: 'Menge',
  unit_cost: 'Einstandspreis',
}

for (const width of [375, 1280]) {
  test(`AUT-4307: an owner imports opening stock with a cutover date and sees the stock value first (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const flowErrors = trackFlowErrors(page)
    const { source, upload, mapping, dryRun, confirm, result } = DE_SETTINGS.dataImport
    const header = Object.values(STOCK_OPENING_COLUMNS).join(';')
    const csv = Buffer.from(`${header}\nOP-1;T-1;MAIN;A-01;2,5;493,80\n`, 'utf8')
    await installSettingsShellMocks(page)
    const { getApplyCount, getUploadBody } = await installImportMocks(page, {
      job: createMockImportJob({
        entity_type: 'STOCK_OPENING_BALANCE',
        file_name: 'anfangsbestand.csv',
        file_sha256: createHash('sha256').update(csv).digest('hex'),
        mapping: STOCK_OPENING_COLUMNS,
        options: { cutover_date: '2026-12-31' },
        totals: {
          rows: 1,
          create: 1,
          update: 0,
          skip: 0,
          error: 0,
          stock_value: { total: '1234.50', control: null, difference: null },
        },
      }),
      rows: [
        {
          row_no: 2,
          external_id: 'OP-1',
          action: 'CREATE',
          entity_id: null,
          errors: [],
          warnings: [{ code: 'IMPORT_BIN_WILL_BE_CREATED', field: 'bin_code', message: 'created' }],
          normalized: { quantity: '2.500', unit_cost: '493.80', line_value: '1234.50', location_code: 'A-01' },
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
      route.fulfill({
        json: {
          data: [
            { entity_type: 'STOCK_OPENING_BALANCE', wizard: true, required_fields: Object.keys(STOCK_OPENING_COLUMNS) },
          ],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/STOCK_OPENING_BALANCE'), (route) =>
      route.fulfill({
        json: {
          entity_type: 'STOCK_OPENING_BALANCE',
          fields: Object.entries(STOCK_OPENING_COLUMNS).map(([key, label_de]) => ({ key, label_de, required: true })),
          csv: `${header}\n`,
        },
      }),
    )
    await page.route(/\/api\/imports\/mapping-profiles\?/, (route) => route.fulfill({ json: { data: [] } }))

    await page.goto('/settings/data-import?entity=STOCK_OPENING_BALANCE')
    await expect(page.getByRole('combobox', { name: source.entityLabel })).toHaveText(
      deEnums.importEntityType.STOCK_OPENING_BALANCE,
    )
    await page.getByRole('button', { name: source.continue }).first().click()
    await page.setInputFiles('#import-file', { name: 'anfangsbestand.csv', mimeType: 'text/csv', buffer: csv })
    await page.getByRole('button', { name: upload.continue }).click()

    const run = page.getByRole('button', { name: mapping.runDryRun })
    await expect(page.getByText(mapping.options.cutoverDateReason)).toBeVisible()
    await expect(run).toBeDisabled()
    await page.getByRole('textbox', { name: `${mapping.options.cutoverDate} *` }).fill('31.12.2026')
    await run.click()

    await expect(page.getByRole('heading', { name: dryRun.title })).toBeVisible()
    expect(getUploadBody()?.toString('utf8')).toContain('"cutover_date":"2026-12-31"')
    const value = page.getByTestId('opening-stock-value')
    await expect(value).toHaveText(/Bestandswert: €\s1\.234,50/)
    await expect(value).toBeInViewport()
    await expect(page.getByText(`${dryRun.totals.cutoverDate.replace('{{value}}', '31.12.2026')}`)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await attachShot(page, testInfo, `opening-stock-import-dry-run-de-${width}`)

    await page.getByRole('button', { name: dryRun.applyImport }).click()
    await page.getByRole('button', { name: confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: result.title })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Status: APPLIED/)).toBeVisible()
    expect(getApplyCount()).toBe(1)
    expect(flowErrors.consoleErrors).toEqual([])
  })
}

test.describe('Data import settings wizard', () => {
  test('happy path: rows with errors are left out after confirming (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flowErrors = trackFlowErrors(page)
    await installSettingsShellMocks(page)
    const { getApplyCount } = await installImportMocks(page, {
      job: createMockImportJob({ totals: { rows: 4, create: 2, update: 0, skip: 0, error: 2 } }),
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')

    await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.tabs.dataImport, exact: true })).toBeVisible()

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()

    const csv = 'Kunden-Nr;Nachname\n100;Demo\n101;Error\n'
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    await expect(
      page.getByText(DE_SETTINGS.dataImport.dryRun.totals.error.replace('{{value}}', '2')),
    ).toBeVisible()

    const apply = page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.importRows.replace('{{value}}', '2').replace('{{total}}', '4') })
    await apply.click()
    await expect(
      page.getByText(DE_SETTINGS.dataImport.confirm.skippedErrors_other.replace('{{value}}', '2')),
    ).toBeVisible()
    await testInfo.attach('data-import-apply-skipped-errors-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page
      .getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm })
      .dblclick()

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText(/Status: APPLIED/)).toBeVisible()
    expect(getApplyCount()).toBe(1)
    await expect(apply).toHaveCount(0)
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport })).toHaveCount(0)
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('AUT-4313: the dry run names unimported columns, a kept block and a missing block reason (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {
      job: createMockImportJob({ totals: { rows: 2, create: 0, update: 1, skip: 0, error: 1 } }),
      rows: [
        {
          row_no: 1,
          external_id: '100',
          action: 'UPDATE',
          entity_id: 'customer-1',
          record_label: 'Franz Größl',
          changes: [{ field: 'last_name', old: 'Groessl', new: 'Größl' }],
          normalized: { first_name: 'Franz', last_name: 'Größl' },
          errors: [],
          warnings: [
            { code: 'IMPORT_CUSTOMER_BLOCK_KEPT', field: 'block_level', message: 'Block kept' },
            { code: 'IMPORT_COLUMN_NOT_IMPORTED', params: { columns: 'Fax' }, message: 'Not imported' },
          ],
        },
        {
          row_no: 2,
          external_id: '101',
          action: 'ERROR',
          entity_id: null,
          errors: [{ code: 'IMPORT_VALUE_REQUIRED', field: 'block_reason', message: 'block_reason is required' }],
          warnings: [],
        },
      ],
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname;Fax\n100;Demo;1\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    const kept = page.getByText(deErrors.codes.IMPORT_CUSTOMER_BLOCK_KEPT)
    await expect(kept).toContainText(deEnums.importField.customer.block_level)
    await expect(kept).toContainText(deErrors.codes.IMPORT_COLUMN_NOT_IMPORTED.replace('{{columns}}', 'Fax'))
    const missingReason = page.getByText(deEnums.importField.customer.block_reason)
    await expect(missingReason).toContainText(deErrors.codes.IMPORT_VALUE_REQUIRED)
    await missingReason.evaluate((cell) => cell.scrollIntoView({ block: 'center' }))
    await testInfo.attach('import-dry-run-customer-issues-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await expect(page.getByRole('cell', { name: DE_SETTINGS.dataImport.dryRun.filter.update })).toBeVisible()
    const record = page.getByRole('button', { name: 'Franz Größl' })
    await record.click()
    await expect(page.getByTestId('dry-run-values-1')).toContainText('Größl')
    await expect(page.getByTestId('dry-run-values-1').getByText('Nachname')).toBeInViewport()
    await record.evaluate((button) => button.scrollIntoView({ block: 'center', inline: 'start' }))
    await testInfo.attach('import-dry-run-record-values-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3476: a shared email shows both names and merges only on "Derselbe Kunde" (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { consoleErrors } = trackFlowErrors(page)
    const failedImports: string[] = []
    page.on('response', (res) => {
      if (res.url().includes('/api/imports/import-job-1') && res.status() >= 400) failedImports.push(res.url())
    })
    await installSettingsShellMocks(page)
    const emailMatch = DE_SETTINGS.dataImport.dryRun.emailMatch
    const warnings = [{ code: 'CUSTOMER_EMAIL_IN_USE', field: 'email', message: 'Email in use' }]
    const sharedRow = (rowNo: number, externalId: string, selectable: boolean, name: string) => ({
      row_no: rowNo,
      external_id: externalId,
      action: 'CREATE',
      entity_id: null,
      errors: [],
      warnings,
      normalized: {
        email_match: { name: 'Anna Mayr', external_id: 'K1', selectable },
        ...(selectable ? { name_change: { from: 'Anna Mayr', to: name } } : {}),
      },
    })
    await installImportMocks(page, {
      job: createMockImportJob({
        options: { update_existing: true },
        totals: { rows: 2, create: 2, update: 0, skip: 0, error: 0 },
      }),
      rows: [sharedRow(1, 'K2', true, 'Bernd Mayr'), sharedRow(2, 'K3', false, 'Clara Mayr')],
    })
    const applyBodies: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/apply'), async (route) => {
      applyBodies.push(route.request().postData() ?? '')
      await route.fallback()
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname\nK2;Mayr\nK3;Mayr\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByLabel(DE_SETTINGS.dataImport.mapping.options.updateExisting).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    const match = page.getByTestId('dry-run-email-match-1')
    const hint = emailMatch.inUseWithId.replace('{{name}}', 'Anna Mayr').replace('{{id}}', 'K1')
    await expect(match.getByText(hint)).toBeVisible()
    await expect(match.getByRole('radio', { name: emailMatch.own })).toBeChecked()
    await expect(page.getByTestId('dry-run-name-change-1')).toHaveText(
      emailMatch.sameRenames.replace('{{from}}', 'Anna Mayr').replace('{{to}}', 'Bernd Mayr'),
    )
    await expect(page.getByTestId('dry-run-email-match-2').getByText(emailMatch.withoutEmail)).toBeVisible()
    await expect(page.getByTestId('dry-run-email-match-2').getByRole('radio')).toHaveCount(0)
    const nameChange = page.getByTestId('dry-run-name-change-1')
    await nameChange.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await expect(nameChange).toBeInViewport({ ratio: 1 })
    await testInfo.attach('import-shared-email-own-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const sameLabel = match.locator('label', { hasText: emailMatch.same })
    expect((await sameLabel.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await sameLabel.click()
    await expect(match.getByRole('radio', { name: emailMatch.same })).toBeChecked()
    await testInfo.attach('import-shared-email-same-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText(DE_SETTINGS.dataImport.confirm.update.replace('{{value}}', '1'))).toBeVisible()
    await dialog.getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible({
      timeout: 15_000,
    })
    expect(applyBodies.map((body) => JSON.parse(body))).toEqual([{ same_customer_row_numbers: [1] }])
    expect(consoleErrors).toEqual([])
    expect(failedImports).toEqual([])
  })

  test('AUT-3705: a supplier matched by email alone shows both names and is renamed only on "Derselbe Lieferant" (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { consoleErrors } = trackFlowErrors(page)
    const failedImports: string[] = []
    page.on('response', (res) => {
      if (res.url().includes('/api/imports/import-job-1') && res.status() >= 400) failedImports.push(res.url())
    })
    await installSettingsShellMocks(page)
    const emailMatch = DE_SETTINGS.dataImport.dryRun.emailMatch
    const names = { from: 'Teile Müller GmbH', to: 'Ganz andere Firma KG' }
    await installImportMocks(page, {
      job: createMockImportJob({
        entity_type: 'VENDOR',
        file_name: 'vendors.csv',
        mapping: { external_id: 'Lieferanten-Nr', name: 'Name', account_number: 'Kontonummer' },
        options: { update_existing: true },
        totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
      }),
      rows: [
        {
          row_no: 1,
          external_id: 'L9',
          action: 'CREATE',
          entity_id: null,
          errors: [],
          warnings: [{ code: 'VENDOR_EMAIL_IN_USE', message: 'Email in use' }],
          normalized: {
            email_match: { name: names.from, account_number: '70001', selectable: true },
            name_change: names,
          },
        },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
      route.fulfill({
        json: { data: [{ entity_type: 'VENDOR', wizard: true, required_fields: ['external_id'] }] },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/VENDOR'), (route) =>
      route.fulfill({
        json: {
          entity_type: 'VENDOR',
          fields: [{ key: 'external_id', label_de: 'Lieferanten-Nr', required: true }],
          csv: 'Lieferanten-Nr;Name\n',
        },
      }),
    )
    const applyBodies: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/apply'), async (route) => {
      applyBodies.push(route.request().postData() ?? '')
      await route.fallback()
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.locator('#import-entity').click()
    await page.getByRole('option', { name: deEnums.importEntityType.VENDOR }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'vendors.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Lieferanten-Nr;Name;Kontonummer\nL9;Ganz andere Firma KG;990001\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByLabel(DE_SETTINGS.dataImport.mapping.options.updateExisting).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    const match = page.getByTestId('dry-run-email-match-1')
    const hint = emailMatch.inUseWithId.replace('{{name}}', names.from).replace('{{id}}', '70001')
    await expect(match.getByText(hint)).toBeVisible()
    await expect(match.getByRole('radio', { name: emailMatch.own_vendor })).toBeChecked()
    const nameChange = page.getByTestId('dry-run-name-change-1')
    await expect(nameChange).toHaveText(
      emailMatch.sameRenames_vendor.replace('{{from}}', names.from).replace('{{to}}', names.to),
    )
    await nameChange.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await expect(nameChange).toBeInViewport({ ratio: 1 })
    await testInfo.attach('import-vendor-email-own-supplier-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const sameLabel = match.locator('label', { hasText: emailMatch.same_vendor })
    expect((await sameLabel.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await sameLabel.click()
    await expect(match.getByRole('radio', { name: emailMatch.same_vendor })).toBeChecked()
    await testInfo.attach('import-vendor-email-same-supplier-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText(DE_SETTINGS.dataImport.confirm.update.replace('{{value}}', '1'))).toBeVisible()
    await dialog.getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible({
      timeout: 15_000,
    })
    expect(applyBodies.map((body) => JSON.parse(body))).toEqual([{ same_customer_row_numbers: [1] }])
    expect(consoleErrors).toEqual([])
    expect(failedImports).toEqual([])
  })

  test('AUT-2965: an older open items file asks for a confirmation before it replaces the current state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})
    const applyBodies: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/apply'), async (route) => {
      applyBodies.push(route.request().postData() ?? '')
      if (applyBodies.length === 1) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION', message: 'confirm' }),
        })
        return
      }
      await route.fallback()
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'open_items.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname\n100;Demo\n101;Error\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.importRows.replace('{{value}}', '1').replace('{{total}}', '2') }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText(DE_SETTINGS.dataImport.confirm.olderSnapshotHint)).toBeVisible()
    const confirm = dialog.getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(DE_SETTINGS.dataImport.confirm.olderSnapshotReason)
    await testInfo.attach('open-items-older-file-confirmation-required-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('checkbox').click()
    await expect(confirm).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('open-items-older-file-confirmed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await confirm.click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible({
      timeout: 15_000,
    })
    expect(JSON.parse(applyBodies[1])).toEqual({ accept_older_snapshot: true })
  })

  test('AUT-3475: a doubtful "1.200" blocks the dry run until the format is chosen (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flowErrors = trackFlowErrors(page)
    await installSettingsShellMocks(page)
    const { getUploadBody } = await installImportMocks(page, {})
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), async (route) => {
      const body = route.request().postData() ?? ''
      if (route.request().method() !== 'POST' || body.includes('ambiguous_number_reading')) {
        await route.fallback()
        return
      }
      await route.fulfill({
        status: 422,
        json: { code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT', message: 'ambiguous', value: '1.200', column: 'EK' },
      })
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'preise.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;EK\n100;1.200\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    const run = page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun })
    await run.click()

    const question = page.getByTestId('import-number-format')
    await expect(question).toContainText('1.200: gemeint 1200 oder 1,20?')
    await expect(run).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(DE_SETTINGS.dataImport.numberFormat.reason)
    await page.getByTestId('disabled-reason').evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await testInfo.attach('data-import-number-format-question-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await question.getByLabel('1200', { exact: true }).check()
    await expect(run).toBeEnabled()
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('data-import-number-format-chosen-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await run.click()

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    expect(getUploadBody()!.toString()).toContain('"ambiguous_number_reading":"thousands"')
    await testInfo.attach('data-import-number-format-dry-run-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // The 422 that asks the question is the only expected failure.
    expect(flowErrors.consoleErrors.filter((text) => !text.includes('422'))).toEqual([])
    expect(flowErrors.failedResponses.filter((text) => !text.includes('422'))).toEqual([])
  })

  test('AUT-2208: Windows-1252 CSV shows correct umlauts in preview and a conversion hint at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    // Unmocked shell endpoints (sites, saved views) answer 502 without a backend; only app errors and failing import calls count.
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls: string[] = []
    page.on('response', (res) => {
      if (res.url().includes('/api/imports') && res.status() >= 400 && !res.url().includes('mapping-profiles')) {
        failedImportCalls.push(`${res.status()} ${res.url()}`)
      }
    })
    await installSettingsShellMocks(page)
    const { getUploadBody } = await installImportMocks(page, {})

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()

    const header = Buffer.from('Kunden-Nr;Nachname;Stra')
    const cp1252 = Buffer.concat([
      header,
      Buffer.from([0xdf]),
      Buffer.from('e\n100;Gr'),
      Buffer.from([0xf6, 0xdf]),
      Buffer.from('inger;Hauptstr.\n'),
    ])
    await page.setInputFiles('#import-file', {
      name: 'kunden-cp1252.csv',
      mimeType: 'text/csv',
      buffer: cp1252,
    })

    await expect(page.getByRole('status').filter({ hasText: DE_SETTINGS.dataImport.upload.encodingConverted })).toBeVisible()
    await testInfo.attach('data-import-cp1252-converted-hint-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await expect(page.getByText('Größinger')).toBeVisible()
    await expect(page.getByText('Straße').first()).toBeVisible()
    await expect(page.locator('body')).not.toContainText('\uFFFD')
    await testInfo.attach('data-import-cp1252-preview-umlauts-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    const body = getUploadBody()
    expect(body).not.toBeNull()
    expect(body!.includes(Buffer.from('Größinger', 'utf8'))).toBe(true)
    expect(body!.includes(Buffer.from([0xf6, 0xdf]))).toBe(false)
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('AUT-2211: source management lives only in its own tab, wizard steps 1-5 show none, no console or network errors', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls: string[] = []
    page.on('response', (res) => {
      if (res.url().includes('/api/imports') && res.status() >= 400 && !res.url().includes('mapping-profiles')) {
        failedImportCalls.push(`${res.status()} ${res.url()}`)
      }
    })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})
    const sourcesRegion = page.getByRole('region', { name: DE_SETTINGS.dataImport.sources.title })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.source.title })).toBeVisible()
    await expect(sourcesRegion).toHaveCount(0)

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.manageSources }).click()
    await expect(sourcesRegion).toBeVisible()
    await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.wizard }).click()
    await expect(sourcesRegion).toHaveCount(0)

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname\n100;Demo\n101;Error\n', 'utf8'),
    })
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.upload.title })).toBeVisible()
    await expect(sourcesRegion).toHaveCount(0)
    await testInfo.attach('settings-data-import-wizard-step2-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun })).toBeVisible()
    await expect(sourcesRegion).toHaveCount(0)
    await testInfo.attach('settings-data-import-wizard-step3-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    await expect(sourcesRegion).toHaveCount(0)
    await testInfo.attach('settings-data-import-wizard-step4-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.importRows.replace('{{value}}', '1').replace('{{total}}', '2') }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.confirm.confirm }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible({
      timeout: 15_000,
    })
    await expect(sourcesRegion).toHaveCount(0)
    await testInfo.attach('settings-data-import-wizard-step5-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('AUT-2617: no raw fixture source and no Entität/Probelauf wording on the import page', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/sources'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            { id: 'source-fixture', key: 'synthetic_dms:synth_fixture', label: 'Synthetic DMS (fixture)', is_default: true, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
            { id: 'source-incadea', key: 'incadea', label: 'incadea', is_default: false, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
          ],
        }),
      })
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('combobox', { name: DE_SETTINGS.dataImport.source.sourceSystemLabel }).click()
    await expect(page.getByRole('option', { name: 'incadea' })).toBeVisible()
    await expect(page.getByText(/fixture/i)).toHaveCount(0)
    await expect(page.getByText(/Entität|Probelauf/)).toHaveCount(0)
    await expect(page.getByText(DE_SETTINGS.dataImport.source.entityLabel, { exact: true })).toBeVisible()
    await testInfo.attach('data-import-compact-wording-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2210: template hint lists required fields and allowed values at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.templateFieldsInfo }).click()

    await expect(page.getByText(DE_SETTINGS.dataImport.source.templateRequired.replace('{{fields}}', 'Kunden-Nr'))).toBeVisible()
    await expect(page.getByText(DE_SETTINGS.dataImport.source.templateAllowedValues)).toBeVisible()
    await expect(page.getByText(DE_SETTINGS.dataImport.source.templateDateFormat)).toBeVisible()
    await testInfo.attach('data-import-template-hint-allowed-values-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('error-rows path: filter and download errors CSV', async ({ page }) => {
    await installSettingsShellMocks(page)
    await installImportMocks(page, {
      job: createMockImportJob({ totals: { rows: 2, create: 0, update: 0, skip: 0, error: 2 } }),
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname\n1;A\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    await page.getByLabel(DE_SETTINGS.dataImport.dryRun.rowFilter).click()
    await page.getByRole('option', { name: DE_SETTINGS.dataImport.dryRun.filter.error }).click()
    await expect(page.getByText(`${deErrors.codes.IMPORT_EXTERNAL_ID_REQUIRED} (Kunden-Nr)`, { exact: false })).toBeVisible()
    await expect(page.getByText('Invalid row')).toHaveCount(0)

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.errorRowsCsv }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toContain('errors')
  })

  test('expired/purged import state at 375px viewport captures screenshot and hides apply/edit', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await installSettingsShellMocks(page)
    const expiredJob = createMockImportJob({
      status: 'CANCELLED' as never,
      options: { cancel_reason: 'expired' },
    })
    await installImportMocks(page, { job: expiredJob })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Kunden-Nr;Nachname\n1;A\n', 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    await expect(page.getByText(DE_SETTINGS.dataImport.dryRun.expired.description)).toBeVisible()
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport })).not.toBeVisible()
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.editMapping })).not.toBeVisible()
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.uploadAgain })).toBeVisible()

    await captureDocScreenshot(page, 'aut-827-import-expired-375.png', { fullPage: true })
  })

  test('undo dialog at 375px viewport has no horizontal overflow and toggle and conflict rows are at least 44px high', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})

    const undoableJob = {
      ...createMockImportJob({
        id: 'job-undo-1',
        status: 'APPLIED',
        totals: { rows: 2, create: 1, update: 1, skip: 0, error: 0 },
      }),
      undoable: true,
      cancellable: false,
    }

    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), async (route) => {
      const url = new URL(route.request().url())
      if (route.request().method() === 'GET' && url.pathname === '/api/imports') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [undoableJob],
            meta: { total: 1, page: 1, limit: 20 },
          }),
        })
        return
      }
      await route.fallback()
    })

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/imports/${undoableJob.id}/undo/preview`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: undoableJob.id,
            status: 'CONFLICT',
            canUndo: true,
            counts: {
              total: 4,
              toDelete: 1,
              toRestore: 1,
              conflicts: 1,
              blocked: 1,
            },
            deletions: [
              {
                rowNumber: 1,
                entityType: 'CUSTOMER',
                entityId: 'cust-1',
                action: 'CREATE',
                status: 'ELIGIBLE',
                displayName: 'Pilot Customer 1',
              },
            ],
            restorations: [
              {
                rowNumber: 2,
                entityType: 'CUSTOMER',
                entityId: 'cust-2',
                action: 'UPDATE',
                status: 'ELIGIBLE',
                displayName: 'Pilot Customer 2',
              },
            ],
            conflicts: [
              {
                rowNumber: 4,
                entityType: 'CUSTOMER',
                entityId: 'cust-4',
                action: 'UPDATE',
                status: 'CONFLICT',
                displayName: 'Pilot Customer 4',
                reason: 'MODIFIED_SINCE_IMPORT',
              },
            ],
            blocked: [
              {
                rowNumber: 3,
                entityType: 'CUSTOMER',
                entityId: 'cust-3',
                action: 'CREATE',
                status: 'BLOCKED',
                displayName: 'Pilot Customer 3',
                reason: 'DOWNSTREAM_WORK_ORDER',
                references: ['wo-1'],
              },
            ],
          }),
        })
      },
    )

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')

    await expect(page.getByRole('heading', { level: 1, name: DE_SETTINGS.tabs.dataImport, exact: true })).toBeVisible({
      timeout: 15_000,
    })

    await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.history }).click()

    const actionsTrigger = page.getByRole('button', { name: /Aktionen für Zeile|Aktionen/i }).first()
    await actionsTrigger.click()

    await page.getByRole('menuitem', { name: DE_SETTINGS.dataImport.history.actions.undo }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.undo.dialogTitle })).toBeVisible()

    const hasDocOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(hasDocOverflow).toBe(false)

    const isDialogOverflowing = await dialog.evaluate((el) => el.scrollWidth > el.clientWidth)
    expect(isDialogOverflowing).toBe(false)

    const toggle = page.getByTestId('undo-blocked-section-toggle')
    await expect(toggle).toBeVisible()
    const box = await toggle.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.height).toBeGreaterThanOrEqual(44)

    const conflictRows = page.getByTestId('undo-conflict-row-label')
    await expect(conflictRows).toHaveCount(1)
    const conflictBox = await conflictRows.first().boundingBox()
    expect(conflictBox).not.toBeNull()
    expect(conflictBox!.height).toBeGreaterThanOrEqual(44)

    await page.screenshot({
      path: 'test-results/aut-846-undo-dialog-375.png',
      fullPage: true,
    })
  })
})

test.describe('AUT-3478: undo of a supplier price list', () => {
  async function openPriceListUndo(page: Page, undo: { status: number; body: unknown }) {
    await page.setViewportSize({ width: 375, height: 812 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})
    const job = {
      ...createMockImportJob({ id: 'job-spl-1', status: 'APPLIED' }),
      entity_type: 'SUPPLIER_PRICE_LIST',
      file_name: 'preisliste.csv',
      undoable: true,
      cancellable: false,
    }
    let undone = false
    const row = (rowNumber: number, action: 'CREATE' | 'UPDATE', name: string, prices: (number | null)[]) => ({
      rowNumber,
      entityType: 'CATALOG_ITEM',
      entityId: `item-${rowNumber}`,
      action,
      status: 'ELIGIBLE',
      displayName: name,
      priceChange: {
        currentCost: prices[0],
        currentRetail: prices[1],
        previousCost: prices[2],
        previousRetail: prices[3],
      },
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      // Like the server, the history reports the job as undone once the undo succeeded.
      const listed = undone ? { ...job, status: 'UNDONE', undoable: false } : job
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [listed], meta: { total: 1, page: 1, limit: 20 } }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/imports\/mapping-profiles(\?.*)?$/), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/undo/preview`), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          jobId: job.id,
          status: 'ELIGIBLE',
          canUndo: true,
          counts: { total: 2, toDelete: 1, toRestore: 1, conflicts: 0, blocked: 0 },
          restorations: [row(1, 'UPDATE', 'BR-100 - Bremsbelag', [11, 16.5, 10, 15])],
          deletions: [row(2, 'CREATE', 'LF-200 - Luftfilter', [12.5, 18.75, null, null])],
          conflicts: [],
          blocked: [],
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/undo`), async (route) => {
      undone = undo.status === 200
      await route.fulfill({
        status: undo.status,
        contentType: 'application/json',
        body: JSON.stringify(undo.body),
      })
    })

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title)
    await corePage.navigate('/settings/data-import')
    await page.getByRole('tab', { name: DE_SETTINGS.dataImport.view.history }).click()
    await page.getByRole('button', { name: /Aktionen für Zeile|Aktionen/i }).first().click()
    await page.getByRole('menuitem', { name: DE_SETTINGS.dataImport.history.actions.undo }).click()
    await expect(page.getByTestId('undo-price-section')).toBeVisible()
    return job
  }

  async function confirmUndo(page: Page) {
    await page.getByTestId('undo-confirm-input').fill(DE_SETTINGS.dataImport.undo.confirmation.keyword)
    await page.getByTestId('undo-submit-button').click()
  }

  test('AUT-3478: preview shows old and new prices and the undo succeeds (375px)', async ({ page }, testInfo) => {
    // Unmocked shell endpoints answer 502 without a backend; only app errors and import calls count.
    const flow = trackFlowErrors(page)
    const failedImportCalls: string[] = []
    page.on('response', (res) => {
      if (res.url().includes('/api/imports') && res.status() >= 400) {
        failedImportCalls.push(`${res.status()} ${res.url()}`)
      }
    })
    await openPriceListUndo(page, {
      status: 200,
      body: { ...createMockImportJob({ id: 'job-spl-1' }), status: 'UNDONE', options: { undo: { blocked: 0 } } },
    })

    const section = page.getByTestId('undo-price-section')
    await expect(section).toContainText('BR-100 - Bremsbelag')
    await expect(section).toContainText(/EK netto €\s11,00 → €\s10,00/)
    await expect(section).toContainText(/VK netto €\s16,50 → €\s15,00/)
    await expect(section).toContainText(DE_SETTINGS.dataImport.undo.prices.removed)
    expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
    await testInfo.attach('price-list-undo-preview-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await confirmUndo(page)
    await expect(page.getByText(DE_SETTINGS.dataImport.undo.toast.success)).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    await testInfo.attach('price-list-undo-success-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flow.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('AUT-3478: a failed undo shows an error and no success (375px)', async ({ page }, testInfo) => {
    await openPriceListUndo(page, {
      status: 409,
      body: { statusCode: 409, code: 'IMPORT_JOB_UNDO_FAILED', message: 'The import could not be undone' },
    })

    await confirmUndo(page)

    await expect(page.getByText(deErrors.codes.IMPORT_JOB_UNDO_FAILED)).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    await expect(page.getByText(DE_SETTINGS.dataImport.undo.toast.success)).toHaveCount(0)
    await testInfo.attach('price-list-undo-failed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1045: custom fields import mapping', () => {
  async function setupCustomFieldsWizard(
    page: Page,
    options: {
      customFieldsEnabled: boolean
      csvContent: string
      createCustomFieldResponse?: { status: number; body: Record<string, unknown> }
    },
  ) {
    await page.addInitScript((enabled) => {
      window.localStorage.setItem('e2e-custom-fields-enabled', enabled ? 'true' : 'false')
    }, options.customFieldsEnabled)
    await installSettingsShellMocks(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'user-admin', email: 'admin@example.com' },
          tenant: { id: 'tenant-1', name: 'Test Tenant' },
          activeRole: 'ADMIN',
          customFieldsEnabled: options.customFieldsEnabled,
        }),
      })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(/\/api\/custom-fields\/definitions(\?.*)?$/),
      async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
        return
      }
      if (route.request().method() === 'POST' && options.createCustomFieldResponse) {
        await route.fulfill({
          status: options.createCustomFieldResponse.status,
          contentType: 'application/json',
          body: JSON.stringify(options.createCustomFieldResponse.body),
        })
        return
      }
      await route.continue()
    })

    await page.goto('/settings/data-import')
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue })).toBeEnabled({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).click()

    const fileInput = page.getByLabel(DE_SETTINGS.dataImport.upload.fileLabel)
    await fileInput.setInputFiles({
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(options.csvContent, 'utf8'),
    })
    await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue })).toBeEnabled()
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).click()
  }

  test('Scenario 1: WHEN an ADMIN maps an unmapped column to a new TEXT custom field THEN dry-run lists the mapped field and count', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await installImportMocks(page, {
      job: createMockImportJob({
        mapping: {
          external_id: 'Kunden-Nr',
          last_name: 'Nachname',
          'custom_fields.altsystem_klasse': 'Altsystem_Klasse',
        },
        totals: {
          rows: 1,
          create: 1,
          update: 0,
          skip: 0,
          error: 0,
          custom_field_counts: { altsystem_klasse: 1 },
        } as ImportJobMock['totals'],
      }),
      rows: [
        {
          row_no: 1,
          external_id: '100',
          action: 'CREATE',
          entity_id: null,
          errors: [],
          warnings: [],
        },
      ],
    })

    await setupCustomFieldsWizard(page, {
      customFieldsEnabled: true,
      csvContent: 'Kunden-Nr;Nachname;Altsystem_Klasse\n100;Muster;Gold\n',
      createCustomFieldResponse: {
        status: 201,
        body: {
          id: 'cf-1',
          entity: 'CUSTOMER',
          key: 'altsystem_klasse',
          label: 'Altsystem_Klasse',
          type: 'TEXT',
          options: null,
          purpose: 'Migration aus Altsystem',
          personal_data: true,
          retention_class: 'PARENT_OBJECT',
          archived: false,
          sort_order: 0,
        },
      },
    })

    const cfCopy = DE_SETTINGS.dataImport.mapping.customFields
    await page.getByRole('combobox', { name: /Altsystem_Klasse/i }).click()
    await page.getByRole('option', { name: cfCopy.createNew }).click()
    await page.getByLabel(cfCopy.purpose).fill('Migration aus Altsystem')
    await page.getByRole('button', { name: cfCopy.createAction }).click()

    await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()
    const countBadge = page.getByText('altsystem_klasse: 1', { exact: true })
    await expect(countBadge).toBeVisible()
    await testInfo.attach('import-custom-fields-mapped-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await countBadge.scrollIntoViewIfNeeded()
    await expect(countBadge).toBeVisible()
    await testInfo.attach('import-custom-fields-mapped-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test('AUT-2966: open-item file with one faulty row shows reason and next step and a disabled apply button with its reason (375px)', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await installSettingsShellMocks(page)
  const openItemJob = {
    ...createMockImportJob({
      id: 'import-job-open-items-1',
      file_name: 'open_items.csv',
      mapping: { external_id: 'external_id', customer_external_id: 'customer_external_id' },
      totals: { rows: 3, create: 2, update: 0, skip: 0, error: 1 },
    }),
    entity_type: 'LEGACY_OPEN_ITEM' as const,
    stalled: false,
    progress: null,
  }
  await installImportMocks(page, {
    job: openItemJob,
    rows: [
      { row_no: 1, external_id: 'OI-1', action: 'CREATE', entity_id: null, errors: [], warnings: [] },
      { row_no: 2, external_id: 'OI-2', action: 'CREATE', entity_id: null, errors: [], warnings: [] },
      {
        row_no: 3,
        external_id: 'OI-3',
        action: 'ERROR',
        entity_id: null,
        errors: [{ code: 'IMPORT_VALUE_REQUIRED', field: 'customer_external_id', message: 'Unknown customer' }],
        warnings: [],
      },
    ],
  })
  // Open items are API-only (no wizard entity type): the dry-run opens from the history via ?job=.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${openItemJob.id}`), async (route) => {
    await route.fulfill({ json: openItemJob })
  })

  await page.goto(`/settings/data-import?job=${openItemJob.id}`)

  const blocked = page.getByTestId('open-item-snapshot-blocked')
  await expect(blocked).toContainText(DE_SETTINGS.dataImport.dryRun.snapshotBlocked.nextStep)
  const apply = page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport })
  await expect(apply).toBeDisabled()
  await expect(page.getByTestId('disabled-reason')).toHaveText(
    DE_SETTINGS.dataImport.dryRun.snapshotBlocked.reason,
  )
  await apply.scrollIntoViewIfNeeded()
  await testInfo.attach('open-item-dry-run-blocked-apply-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await blocked.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await testInfo.attach('open-item-dry-run-blocked-alert-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('AUT-2975: open-item amount above the limit is an error row that names field and reason (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await installSettingsShellMocks(page)
  const openItemJob = {
    ...createMockImportJob({
      id: 'import-job-open-items-big',
      file_name: 'open_items.csv',
      mapping: { external_id: 'external_id', original_amount: 'original_amount' },
      totals: { rows: 1, create: 0, update: 0, skip: 0, error: 1 },
    }),
    entity_type: 'LEGACY_OPEN_ITEM' as const,
    stalled: false,
    progress: null,
  }
  const error = { code: 'IMPORT_AMOUNT_OUT_OF_RANGE', field: 'original_amount', message: 'out of range' }
  await installImportMocks(page, {
    job: openItemJob,
    rows: [{ row_no: 2, external_id: 'OI-BIG', action: 'ERROR', entity_id: null, errors: [error], warnings: [] }],
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${openItemJob.id}`), async (route) => {
    await route.fulfill({ json: openItemJob })
  })

  await page.goto(`/settings/data-import?job=${openItemJob.id}`)

  const reason = page.getByText(deErrors.codes.IMPORT_AMOUNT_OUT_OF_RANGE)
  await expect(reason).toContainText(`(${deEnums.importAmountField.original_amount})`)
  await expect(page.getByRole('button', { name: DE_SETTINGS.dataImport.dryRun.applyImport })).toBeDisabled()
  await reason.scrollIntoViewIfNeeded()
  await testInfo.attach('open-item-dry-run-amount-too-large-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

for (const { lng, settings, errors } of [
  { lng: 'de', settings: DE_SETTINGS, errors: deErrors },
  { lng: 'en', settings: enSettings, errors: enErrors },
]) {
  for (const repeated of [true, false]) {
    const state = repeated ? 'possible-duplicate-warning' : 'partial-items-no-warning'
    test(`AUT-2976: open-item dry run ${repeated ? 'warns on a repeated document' : 'has no warning for partial items'} and stays applicable (${lng}, 375px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), lng)
      await installSettingsShellMocks(page)
      const job = {
        ...createMockImportJob({
          id: 'import-job-open-items-duplicate',
          file_name: 'open_items.csv',
          mapping: { external_id: 'external_id', doc_no: 'doc_no' },
          totals: { rows: 2, create: 2, update: 0, skip: 0, error: 0 },
        }),
        entity_type: 'LEGACY_OPEN_ITEM' as const,
        stalled: false,
        progress: null,
      }
      const code = 'IMPORT_OPEN_ITEM_POSSIBLE_DUPLICATE'
      const mocks = await installImportMocks(page, {
        job,
        rows: [
          { row_no: 20, external_id: 'OI-1', action: 'CREATE', entity_id: null, errors: [], warnings: [] },
          {
            row_no: 21,
            external_id: 'OI-2',
            action: 'CREATE',
            entity_id: null,
            errors: [],
            warnings: repeated ? [{ code, message: 'Possible duplicate', params: { row: '20' } }] : [],
          },
        ],
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}`), async (route) => {
        await route.fulfill({ json: job })
      })

      await page.goto(`/settings/data-import?job=${job.id}`)

      const warning = settings.dataImport.dryRun.issueWarning.replace(
        '{{message}}',
        errors.codes[code].replace('{{row}}', '20'),
      )
      const repeatedRow = page.getByRole('row').filter({ hasText: 'OI-2' })
      await expect(repeatedRow).toBeVisible()
      await expect(page.getByText(warning, { exact: true })).toHaveCount(repeated ? 1 : 0)
      await repeatedRow.getByRole('cell').last().scrollIntoViewIfNeeded()
      await testInfo.attach(`open-item-${state}-${lng}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const apply = page.getByRole('button', { name: settings.dataImport.dryRun.applyImport })
      await expect(apply).toBeEnabled()
      await apply.click()
      await page.getByRole('button', { name: settings.dataImport.confirm.confirm }).click()
      await expect.poll(mocks.getApplyCount).toBe(1)
    })
  }
}

test('AUT-636: TYRE_SET wizard step shows returned-history option and localized dry-run issues at 1280 and 375 px', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await installSettingsShellMocks(page)
  const tyreJob = createMockImportJob({
    id: 'import-job-tyre-1',
    entity_type: 'CUSTOMER',
    file_name: 'tyre_sets.csv',
    mapping: {
      external_id: 'external_id',
      customer_external_id: 'customer_external_id',
      site_code: 'site_code',
      label: 'label',
      season: 'season',
      tyre_count: 'tyre_count',
      rim_type: 'rim_type',
      status: 'status',
    },
    options: { include_returned_history: true },
    totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 },
  })
  await installImportMocks(page, {
    job: { ...tyreJob, entity_type: 'TYRE_SET' as unknown as 'CUSTOMER' },
    rows: [
      {
        row_no: 1,
        external_id: 'TYRE-001',
        action: 'CREATE',
        entity_id: null,
        errors: [],
        warnings: [{ code: 'IMPORT_TYRE_MIXED_SEASONS', field: 'season', message: 'Mixed seasons' }],
      },
      {
        row_no: 2,
        external_id: 'TYRE-002',
        action: 'ERROR',
        entity_id: null,
        errors: [{ code: 'IMPORT_VALUE_REQUIRED', field: 'customer_external_id', message: 'Required' }],
        warnings: [],
      },
    ],
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { entity_type: 'CUSTOMER', wizard: true, required_fields: ['external_id'] },
          {
            entity_type: 'TYRE_SET',
            wizard: true,
            required_fields: [
              'external_id',
              'customer_external_id',
              'site_code',
              'label',
              'season',
              'tyre_count',
              'rim_type',
              'status',
            ],
          },
        ],
      }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/TYRE_SET'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entity_type: 'TYRE_SET',
        fields: [{ key: 'external_id', label_de: 'Reifensatz-Nr', required: true }],
        csv: 'external_id;customer_external_id;site_code;label;season;tyre_count;rim_type;status\n',
      }),
    })
  })

  await page.goto('/settings/data-import')
  await page.locator('#import-entity').click()
  await page.getByRole('option', { name: 'Reifensätze' }).click()
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).click()

  const csvBody =
    'external_id;customer_external_id;site_code;label;season;tyre_count;rim_type;status\n' +
    'TYRE-001;CUST-001;SITE-A;Winterreifen;WINTER;4;ALLOY;IN_STORAGE\n'
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tyre_sets.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvBody, 'utf8'),
  })
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()

  const returnedOption = page.getByLabel(DE_SETTINGS.dataImport.mapping.options.includeReturnedHistory)
  await returnedOption.scrollIntoViewIfNeeded()
  await expect(returnedOption).toBeVisible()
  await returnedOption.click()
  await expect(returnedOption).toBeChecked()
  await testInfo.attach('tyre-set-import-mapping-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await page.setViewportSize({ width: 375, height: 812 })
  await returnedOption.scrollIntoViewIfNeeded()
  await expect(returnedOption).toBeVisible()
  await testInfo.attach('tyre-set-import-mapping-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()
  const mixedWarning = page.getByText(deErrors.codes.IMPORT_TYRE_MIXED_SEASONS)
  await expect(mixedWarning).toBeVisible()
  await expect(page.getByText(deErrors.codes.IMPORT_VALUE_REQUIRED)).toBeVisible()
  await testInfo.attach('tyre-set-import-dry-run-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await page.setViewportSize({ width: 375, height: 812 })
  await mixedWarning.scrollIntoViewIfNeeded()
  await expect(mixedWarning).toBeVisible()
  await testInfo.attach('tyre-set-import-dry-run-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('AUT-3474: vehicle dry run reports unreadable, negative and decimal mileage with the field name (375px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const flowErrors = trackFlowErrors(page)
  const failedImportCalls: string[] = []
  page.on('response', (res) => {
    if (res.url().includes('/api/imports') && res.status() >= 400 && !res.url().includes('mapping-profiles')) {
      failedImportCalls.push(`${res.status()} ${res.url()}`)
    }
  })
  await installSettingsShellMocks(page)
  const mileageError = { code: 'IMPORT_MILEAGE_INVALID', field: 'mileage', message: 'Invalid mileage' }
  const csv = Buffer.from(
    'Fahrzeug-Nr;Marke;Modell;Baujahr;Kilometerstand\nV-1;VW;Golf;2020;abc\nV-2;VW;Golf;2020;-50\nV-3;VW;Golf;2020;1250,5\n',
    'utf8',
  )
  const fields = [
    { key: 'external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'make', label_de: 'Marke', required: true },
    { key: 'model', label_de: 'Modell', required: true },
    { key: 'year', label_de: 'Baujahr', required: true },
    { key: 'mileage', label_de: 'Kilometerstand', required: false },
  ]
  const job = createMockImportJob({
    entity_type: 'VEHICLE',
    file_sha256: createHash('sha256').update(csv).digest('hex'),
    mapping: Object.fromEntries(fields.map((field) => [field.key, field.label_de])),
    totals: { rows: 3, create: 0, update: 0, skip: 0, error: 3 },
  })
  await installImportMocks(page, { job })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${job.id}/rows`), (route) =>
    route.fulfill({
      json: {
        data: [1, 2, 3].map((rowNo) => ({
          row_no: rowNo,
          external_id: `V-${rowNo}`,
          action: 'ERROR',
          entity_id: null,
          errors: [mileageError],
          warnings: [],
        })),
        meta: { total: 3, page: 1, limit: 200 },
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
    route.fulfill({
      json: {
        data: [{ entity_type: 'VEHICLE', wizard: true, required_fields: ['external_id', 'make', 'model', 'year'] }],
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/VEHICLE'), (route) =>
    route.fulfill({ json: { entity_type: 'VEHICLE', fields, csv: 'Fahrzeug-Nr;Marke;Modell;Baujahr;Kilometerstand\n' } }),
  )

  await page.goto('/settings/data-import')
  await page.locator('#import-entity').click()
  await page.getByRole('option', { name: 'Fahrzeug', exact: true }).click()
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
  await page.setInputFiles('#import-file', {
    name: 'vehicles.csv',
    mimeType: 'text/csv',
    buffer: csv,
  })
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
  await page.getByRole('button', { name: DE_SETTINGS.dataImport.mapping.runDryRun }).click()

  const messages = page.getByText(deErrors.codes.IMPORT_MILEAGE_INVALID)
  await expect(messages).toHaveCount(3)
  await expect(messages.first()).toContainText('(Kilometerstand)')
  await expect(page.getByText(DE_SETTINGS.dataImport.dryRun.stale.title)).toHaveCount(0)
  await messages.first().scrollIntoViewIfNeeded()
  await testInfo.attach('vehicle-import-mileage-invalid-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(flowErrors.consoleErrors).toEqual([])
  expect(failedImportCalls).toEqual([])
})

test.describe('AUT-3479: vehicle import with a value out of range (375px)', () => {
  const dryRunText = DE_SETTINGS.dataImport.dryRun

  const plannedRow = (rowNo: number, entityId: string | null) => ({
    row_no: rowNo,
    external_id: `V-${rowNo}`,
    action: 'CREATE',
    entity_id: entityId,
    errors: [],
    warnings: [],
  })
  const errorRow = (rowNo: number, code: string, field?: string) => ({
    ...plannedRow(rowNo, null),
    action: 'ERROR',
    errors: [{ code, field, message: code }],
  })

  async function openJob(
    page: Page,
    job: Partial<ImportJobMock>,
    rows: Array<ReturnType<typeof plannedRow>>,
  ) {
    const mock = createMockImportJob({ entity_type: 'VEHICLE', file_name: 'fahrzeuge.csv', ...job })
    await page.setViewportSize({ width: 375, height: 812 })
    await installSettingsShellMocks(page)
    await installImportMocks(page, { job: mock, rows })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${mock.id}`), (route) =>
      route.fulfill({ json: mock }),
    )
    // The shared mocks cover CUSTOMER only, and their `?*` glob misses this query.
    await page.route(/\/api\/imports\/mapping-profiles\?/, (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/VEHICLE'), (route) =>
      route.fulfill({ json: { entity_type: 'VEHICLE', fields: [], csv: '' } }),
    )
    const failedImportCalls: string[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/imports') && response.status() >= 400) {
        failedImportCalls.push(`${response.status()} ${response.url()}`)
      }
    })
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/imports')) failedImportCalls.push(`failed ${request.url()}`)
    })
    await page.goto(`/settings/data-import?job=${mock.id}`)
    return failedImportCalls
  }

  test('an implausible mileage is an error row that names the field', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls = await openJob(page, { totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 } }, [
      plannedRow(1, null),
      errorRow(2, 'IMPORT_MILEAGE_INVALID', 'mileage'),
    ])

    const message = page.getByText(deErrors.codes.IMPORT_MILEAGE_INVALID)
    await expect(message).toContainText('(Kilometerstand)')
    await message.scrollIntoViewIfNeeded()
    await testInfo.attach('vehicle-import-mileage-error-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('a row that fails during apply leaves the other rows imported', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls = await openJob(
      page,
      { status: 'APPLIED', totals: { rows: 3, create: 2, update: 0, skip: 0, error: 1 } },
      [plannedRow(1, 'v-1'), errorRow(2, 'NUMERIC_VALUE_OUT_OF_RANGE'), plannedRow(3, 'v-3')],
    )

    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible()
    const message = page.getByText(deErrors.codes.NUMERIC_VALUE_OUT_OF_RANGE)
    await message.scrollIntoViewIfNeeded()
    await expect(message).toBeVisible()
    await testInfo.attach('vehicle-import-row-failed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('an aborted import shows which rows were created', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls = await openJob(
      page,
      {
        status: 'FAILED',
        totals: { rows: 2, create: 1, update: 0, skip: 0, error: 0 },
        written: { create: 1, update: 0 },
        undoable: true,
      },
      [plannedRow(1, 'v-1'), plannedRow(2, null)],
    )

    await expect(page.getByTestId('import-failed-written')).toContainText(
      DE_SETTINGS.dataImport.result.writtenUndoHint,
    )
    await expect(page.getByTestId('import-row-state-1')).toHaveText(dryRunText.rowState.created)
    await expect(page.getByTestId('import-row-state-2')).toHaveText(dryRunText.rowState.notCreated)
    await page
      .getByRole('link', { name: DE_SETTINGS.dataImport.result.auditLink })
      .evaluate((link) => link.scrollIntoView({ block: 'center' }))
    await expect(page.getByTestId('import-row-state-1')).toBeInViewport({ ratio: 1 })
    await testInfo.attach('vehicle-import-aborted-rows-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test.describe('AUT-4305: opening stock with a fraction on a piece item', () => {
    const openStockJob = async (page: Page, job: Partial<ImportJobMock>, rows: Parameters<typeof openJob>[2]) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/imports/templates/STOCK_OPENING_BALANCE'), (route) =>
        route.fulfill({ json: { entity_type: 'STOCK_OPENING_BALANCE', fields: [], csv: '' } }),
      )
      return openJob(page, { entity_type: 'STOCK_OPENING_BALANCE', file_name: 'stock_opening.csv', ...job }, rows)
    }

    test('the dry run names row, SKU, unit and quantity and keeps the other row', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      const params = { row: '1', sku: 'OIL-5W30', unit: 'Stk', quantity: '4.5' }
      const failedImportCalls = await openStockJob(
        page,
        { totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 } },
        [
          {
            ...plannedRow(1, null),
            action: 'ERROR',
            errors: [{ code: 'IMPORT_QUANTITY_NOT_WHOLE', field: 'quantity', message: 'x', params }],
          },
          plannedRow(2, null),
        ],
      )

      const message = page.getByText('Zeile 1, SKU OIL-5W30: Menge 4,5 ist keine ganze Zahl')
      await expect(message).toContainText('Einheit Stk')
      await message.evaluate((cell) => cell.scrollIntoView({ block: 'center' }))
      await expect(message).toBeInViewport({ ratio: 1 })
      await testInfo.attach('opening-stock-fraction-error-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(flowErrors.consoleErrors).toEqual([])
      expect(failedImportCalls).toEqual([])
    })

    test('a row the ledger rejects during apply leaves the other row imported', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      const failedImportCalls = await openStockJob(
        page,
        { status: 'APPLIED', totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 } },
        [errorRow(1, 'STOCK_QUANTITY_NOT_WHOLE'), plannedRow(2, 'p-2')],
      )

      await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.result.title })).toBeVisible()
      const message = page.getByText(deErrors.codes.STOCK_QUANTITY_NOT_WHOLE)
      await message.evaluate((cell) => cell.scrollIntoView({ block: 'center' }))
      await expect(message).toBeInViewport({ ratio: 1 })
      await testInfo.attach('opening-stock-row-failed-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(flowErrors.consoleErrors).toEqual([])
      expect(failedImportCalls).toEqual([])
    })
  })
})

test.describe('AUT-3483: columns the import leaves out', () => {
  const mapping = DE_SETTINGS.dataImport.mapping
  const skipped = (count: number, columns: string) =>
    (count === 1 ? mapping.skipped_one : mapping.skipped_other)
      .replace('{{count}}', String(count))
      .replace('{{columns}}', columns)
  const trigger = (page: Page, field: string) =>
    page.getByRole('combobox', { name: mapping.mapAria.replace('{{field}}', field), exact: true })

  async function openMapping(page: Page, csv: string, job?: ImportJobMock) {
    await page.setViewportSize({ width: 375, height: 812 })
    await installSettingsShellMocks(page)
    const mocks = await installImportMocks(page, { job })
    // The `?*` glob of the shared mocks does not match this query, so the request would leave the browser.
    await page.route(/\/api\/imports\/mapping-profiles\?/, (route) => route.fulfill({ json: { data: [] } }))
    await page.goto('/settings/data-import')
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    })
    await page.getByRole('button', { name: DE_SETTINGS.dataImport.upload.continue }).click()
    await expect(page.getByRole('heading', { name: mapping.title })).toBeVisible()
    return mocks
  }

  function trackFailedImportCalls(page: Page) {
    const failed: string[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/imports') && response.status() >= 400) {
        failed.push(`${response.status()} ${response.url()}`)
      }
    })
    return failed
  }

  async function select(page: Page, field: string, option: string) {
    await trigger(page, field).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }

  async function attachAt(page: Page, testInfo: TestInfo, name: string, text: Locator) {
    await text.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
  }

  test('recognizes legacy headings and names the left-out columns in mapping and dry run', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls = trackFailedImportCalls(page)
    const csv = 'Kdnr;Art;Vorname;Zuname;Mailadresse;Notiz;Rabatt;Leer\n100;Privat;Eva;Demo;eva@example.com;x;5;\n'
    // The job echoes the suggested mapping of this file, so the dry run is not marked as outdated.
    const job = createMockImportJob({
      file_sha256: createHash('sha256').update(csv).digest('hex'),
      mapping: { external_id: 'Kdnr', type: 'Art', first_name: 'Vorname', last_name: 'Zuname', email: 'Mailadresse' },
    })
    await openMapping(page, csv, job)

    await expect(trigger(page, 'Kunden-Nr')).toHaveText('Kdnr')
    await expect(trigger(page, 'Typ')).toHaveText('Art')
    await expect(trigger(page, 'Nachname')).toHaveText('Zuname')
    await expect(trigger(page, 'E-Mail')).toHaveText('Mailadresse')
    const notice = page.getByText(skipped(2, 'Notiz, Rabatt'), { exact: true })
    await expect(notice).toBeVisible()
    await attachAt(page, testInfo, 'data-import-skipped-mapping-de-375', notice)

    await page.getByRole('button', { name: mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    await expect(notice).toBeVisible()
    await expect(page.getByText(DE_SETTINGS.dataImport.dryRun.stale.title)).toHaveCount(0)
    await attachAt(page, testInfo, 'data-import-skipped-dry-run-de-375', notice)

    expect(flowErrors.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('AUT-4313: maps the block and salutation headings of the customer template by itself', async ({ page }, testInfo) => {
    const { getUploadBody } = await openMapping(page, 'Kdnr;Zuname;Anrede;Sperrstufe;Sperrgrund\n100;Demo;MS;ALL;Offen\n')

    await expect(trigger(page, 'Anrede')).toHaveText('Anrede')
    await expect(trigger(page, 'Sperrstufe')).toHaveText('Sperrstufe')
    await expect(trigger(page, 'Sperrgrund')).toHaveText('Sperrgrund')
    await expect(page.getByText(/nicht übernommen/)).toHaveCount(0)
    await attachAt(page, testInfo, 'data-import-customer-block-mapping-de-375', trigger(page, 'Sperrgrund'))

    await page.getByRole('button', { name: mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    const uploaded = getUploadBody()?.toString('utf8')
    expect(uploaded).toContain('"block_level":"Sperrstufe"')
    expect(uploaded).toContain('"block_reason":"Sperrgrund"')
  })

  test('shows no notice when every filled column is imported', async ({ page }, testInfo) => {
    await openMapping(page, 'Kdnr;Zuname;Leer\n100;Demo;\n')

    await expect(trigger(page, 'Nachname')).toHaveText('Zuname')
    await expect(page.getByText(/nicht übernommen/)).toHaveCount(0)
    await attachAt(page, testInfo, 'data-import-nothing-skipped-de-375', page.getByRole('button', { name: mapping.runDryRun }))
  })

  test('marks a column that two fields use', async ({ page }, testInfo) => {
    await openMapping(page, 'Kdnr;Vorname\n100;Eva\n')

    await select(page, 'Nachname', 'Vorname')
    const marks = page.getByText(mapping.reused, { exact: true })
    await expect(marks).toHaveCount(2)
    await expect(trigger(page, 'Nachname')).toHaveAccessibleDescription(mapping.reused)
    await attachAt(page, testInfo, 'data-import-reused-column-de-375', marks.last())
  })

  test('tells repeated headings apart and uploads the picked one without console errors', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    const failedImportCalls = trackFailedImportCalls(page)
    const { getUploadBody } = await openMapping(page, 'Kdnr;Telefon;Telefon\n100;111;222\n')

    await expect(trigger(page, 'Telefon')).toHaveText('Telefon (Spalte 2)')
    await trigger(page, 'Telefon').click()
    await expect(page.getByRole('option', { name: 'Telefon (Spalte 3)', exact: true })).toBeVisible()
    await testInfo.attach('data-import-repeated-headings-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('option', { name: 'Telefon (Spalte 3)', exact: true }).click()
    await expect(page.getByText(skipped(1, 'Telefon (Spalte 2)'), { exact: true })).toBeVisible()

    await page.getByRole('button', { name: mapping.runDryRun }).click()
    await expect(page.getByRole('heading', { name: DE_SETTINGS.dataImport.dryRun.title })).toBeVisible()
    expect(getUploadBody()?.toString('utf8')).toContain('"phone":"Telefon (Spalte 3)"')
    expect(flowErrors.consoleErrors).toEqual([])
    expect(failedImportCalls).toEqual([])
  })

  test('names a missing required field in German', async ({ page }, testInfo) => {
    await openMapping(page, 'Spitzname\nEva\n')

    const missing = page.getByText(mapping.missingRequired.replace('{{fields}}', 'Kunden-Nr'), { exact: true })
    await expect(missing).toBeVisible()
    await expect(trigger(page, 'Kunden-Nr')).toBeVisible()
    await expect(page.getByRole('button', { name: mapping.runDryRun })).toBeDisabled()
    await attachAt(page, testInfo, 'data-import-missing-required-german-de-375', missing)
  })
})

test('AUT-4338: labor dry-run shows the time in hours and warns about an unlikely value (375px)', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await installSettingsShellMocks(page)
  const laborJob = {
    ...createMockImportJob({
      id: 'import-job-labor-hours',
      file_name: 'labor_operations.csv',
      mapping: { external_id: 'external_id', standard_aw: 'standard_aw' },
      totals: { rows: 2, create: 2, update: 0, skip: 0, error: 0 },
    }),
    entity_type: 'LABOR_OPERATION' as const,
    stalled: false,
    progress: null,
  }
  const laborRow = (rowNo: number, hours: number, unlikely: boolean) => ({
    row_no: rowNo,
    external_id: `OP-${rowNo}`,
    action: 'CREATE',
    entity_id: null,
    errors: [],
    warnings: unlikely ? [{ code: 'LABOR_TIME_UNLIKELY', field: 'standard_aw', message: 'Unlikely' }] : [],
    normalized: { code: `OP-${rowNo}`, standard_hours: hours, standard_aw: hours * 10 },
  })
  await installImportMocks(page, { job: laborJob, rows: [laborRow(1, 1.5, false), laborRow(2, 120, true)] })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${laborJob.id}`), async (route) => {
    await route.fulfill({ json: laborJob })
  })

  await page.goto(`/settings/data-import?job=${laborJob.id}`)

  await expect(page.getByTestId('dry-run-hours-1')).toHaveText('1,5 Std.')
  await expect(page.getByTestId('dry-run-hours-2')).toHaveText('120 Std.')
  await expect(page.getByText(deErrors.codes.LABOR_TIME_UNLIKELY)).toBeVisible()
  await page.getByTestId('dry-run-hours-2').scrollIntoViewIfNeeded()
  await testInfo.attach('labor-import-dry-run-hours-warning-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

/** AUT-2969: an open items file replaces the whole snapshot, so the dry run says what drops out. */
test.describe('AUT-2969 open items replacement', () => {
  const de = DE_SETTINGS.dataImport
  // Headings equal to the field keys, so the wizard maps every required column by itself. The job's mapping has to
  // match that one, or the dry run counts as outdated and cannot be applied.
  const cells = {
    external_id: 'OI001',
    customer_external_id: 'C001',
    legal_entity_code: 'Betrieb',
    doc_type: 'INVOICE',
    doc_no: 'OLD-1',
    doc_date: '2026-01-02',
    currency: 'EUR',
    original_amount: '100',
    remaining_amount: '100',
    balance_as_of: '2026-01-16',
  }
  const columns = Object.keys(cells)
  const job = {
    id: 'job-2969',
    entity_type: 'LEGACY_OPEN_ITEM',
    source_system: 'quelle-b',
    file_name: 'open_items.csv',
    file_sha256: 'sha-2969',
    status: 'DRY_RUN_DONE',
    mapping: Object.fromEntries(columns.map((column) => [column, column])),
    options: {},
    totals: {
      rows: 1,
      create: 1,
      update: 0,
      skip: 0,
      error: 0,
      open_items_comparison: {
        current_count: 63,
        current_sum: '8425.00',
        current_as_of: '2026-01-16',
        current_sources: ['quelle-b'],
        incoming_count: 1,
        incoming_sum: '100.00',
        removed: 62,
        added: 0,
        changed: 1,
        large_drop: true,
        source_changed: false,
      },
    },
    created_by: null,
    created_at: '2026-01-17T00:00:00.000Z',
    applied_at: null,
  }

  test('WHEN a one-row file meets 63 items THEN the comparison and the confirmation fit a phone (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const route = (path: string, body: unknown, status = 200) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill({ status, json: body }))
    await route('/api/imports/sources', {
      data: [
        {
          id: 'source-b',
          key: 'quelle-b',
          label: 'quelle-b',
          is_default: true,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    await route('/api/imports/entity-types', {
      data: [{ entity_type: 'LEGACY_OPEN_ITEM', wizard: true, required_fields: [] }],
    })
    await route('/api/imports/templates/LEGACY_OPEN_ITEM', {
      entity_type: 'LEGACY_OPEN_ITEM',
      fields: [],
      csv: 'external_id\n',
    })
    await route('/api/imports/mapping-profiles?*', { data: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (r) =>
      r.request().method() === 'POST' ? r.fulfill({ status: 201, json: job }) : r.fallback(),
    )
    await route(`/api/imports/${job.id}/rows`, { data: [], meta: { total: 0, page: 1, limit: 200 } })

    await page.goto('/settings/data-import?entity=LEGACY_OPEN_ITEM')
    await page.getByRole('button', { name: de.source.continue }).first().click()
    await page.setInputFiles('#import-file', {
      name: 'open_items.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`${columns.join(';')}\n${Object.values(cells).join(';')}\n`, 'utf8'),
    })
    await page.getByRole('button', { name: de.upload.continue }).click()
    await page.getByRole('button', { name: de.mapping.runDryRun }).click()

    const panel = page.getByTestId('open-items-comparison')
    await expect(panel).toContainText(de.openItems.largeDrop)
    await panel.scrollIntoViewIfNeeded()
    await testInfo.attach('open-items-compare-drop-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: de.dryRun.applyImport }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('button', { name: de.confirm.confirm })).toBeDisabled()
    const label = dialog.locator('label', { has: page.getByRole('checkbox') })
    await expect.poll(heightOf(label)).toBeGreaterThanOrEqual(44)
  })
})

for (const locale of ['de', 'en'] as const) {
  test(`AUT-2968: restoring the previous open item snapshot asks first and names both states (${locale}, 375px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const settings = locale === 'de' ? DE_SETTINGS : (enSettings as unknown as typeof DE_SETTINGS)
    const common = locale === 'de' ? DE_COMMON : (enCommon as unknown as typeof DE_COMMON)
    const { history, restore } = settings.dataImport
    await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), locale)
    await installSettingsShellMocks(page)
    await installImportMocks(page, {})
    const current = { run_id: 'run-2', as_of: '2026-10-02', count: 1, remaining_amount: '5.00' }
    const previous = { run_id: 'run-1', as_of: '2026-10-01', count: 3, remaining_amount: '88.00' }
    let mode: 'error' | 'none' | 'previous' = 'error'
    let confirmed: unknown
    const job = (id: string, file: string, isCurrent: boolean) => ({
      ...createMockImportJob({
        id,
        entity_type: 'LEGACY_OPEN_ITEM',
        file_name: file,
        status: 'APPLIED',
        totals: { rows: 3, create: 3, update: 0, skip: 0, error: 0 },
      }),
      is_current_snapshot: isCurrent,
      undoable: false,
      cancellable: false,
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), async (route) => {
      const restored = confirmed !== undefined
      // A slow history refresh must not keep the dialog of a finished restore open.
      if (restored) await new Promise((resolve) => setTimeout(resolve, 500))
      const data = [job('import-job-1', 'falsch.csv', !restored), job('import-job-right', 'richtig.csv', restored)]
      return route.fulfill({ json: { data, meta: { total: 2, page: 1, limit: 20 } } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/imports/import-job-1/restore-previous'), (route) => {
      if (route.request().method() === 'POST') {
        confirmed = route.request().postDataJSON()
        return route.fulfill({ json: { legal_entity_name: 'Muster GmbH', current, previous } })
      }
      // The replaced job has no preview any more, as on the server.
      if (mode === 'error' || confirmed !== undefined) {
        return route.fulfill({ status: 409, json: { code: 'IMPORT_SNAPSHOT_NOT_CURRENT' } })
      }
      return route.fulfill({
        json: { legal_entity_name: 'Muster GmbH', current, previous: mode === 'previous' ? previous : null },
      })
    })
    const dialog = page.getByRole('dialog')
    const openDialog = async () => {
      await page.goto('/settings/data-import')
      await page.getByRole('tab', { name: settings.dataImport.view.history }).click()
      await page
        .getByRole('button', { name: common.dataTable.rowActionsFor.replace('{{name}}', history.rowAria.replace('{{file}}', 'falsch.csv')) })
        .click()
      await page.getByRole('menuitem', { name: history.actions.restorePrevious }).click()
      await expect(dialog).toBeVisible()
    }
    const attach = async (name: string) =>
      testInfo.attach(`${name}-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    const submit = page.getByTestId('restore-submit-button')

    await openDialog()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(submit).toBeDisabled()
    await attach('open-item-restore-error')

    mode = 'none'
    await openDialog()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(restore.noPrevious)
    await expect(submit).toBeDisabled()
    await attach('open-item-restore-no-previous')

    mode = 'previous'
    await openDialog()
    for (const [testId, count] of [['restore-current', '1'], ['restore-previous', '3']]) {
      const card = dialog.getByTestId(testId)
      await expect(card).toContainText(restore.asOf)
      await expect(card.locator('dd').nth(1)).toHaveText(count)
    }
    await expect(dialog.getByTestId('restore-current')).toContainText(/5[.,]00/)
    await expect(dialog.getByTestId('restore-previous')).toContainText(/88[.,]00/)
    await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    expect(confirmed).toBeUndefined()
    await expect(dialog.getByRole('button', { name: restore.hintLabel })).toBeVisible()
    await attach('open-item-restore-confirm')

    await dialog.evaluate((node) => {
      new MutationObserver(() => {
        if (node.querySelector('[role="alert"]')) document.body.dataset.restoreAlert = 'seen'
      }).observe(node, { childList: true, subtree: true })
    })
    await submit.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('body')).not.toHaveAttribute('data-restore-alert', 'seen')
    await expect(page.getByText(restore.done, { exact: true })).toBeVisible()
    expect(confirmed).toEqual({ previousRunId: 'run-1' })
    const badge = (id: string) => page.locator(`[data-row-id="${id}"]`).getByText(history.currentSnapshot, { exact: true })
    await expect(badge('import-job-right')).toBeVisible()
    await expect(badge('import-job-1')).toHaveCount(0)
    await testInfo.attach(`open-item-restore-done-${locale}-375`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
}
