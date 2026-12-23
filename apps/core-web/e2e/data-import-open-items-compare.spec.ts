import { expect, test, type Page, type TestInfo } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import { trackFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-2969: an open items file replaces the whole snapshot, so the dry run says what drops out. */
const JOB_ID = 'job-2969'
const SOURCE = 'quelle-b'
const de = deSettings.dataImport
const en = enSettings.dataImport

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{{${key}}}`, value), text)

type Comparison = {
  current_count: number
  current_sum: string
  current_sources: string[]
  incoming_count: number
  incoming_sum: string
  removed: number
  added: number
  changed: number
  large_drop: boolean
  source_changed: boolean
}

const ONE_ROW: Comparison = {
  current_count: 63,
  current_sum: '8425.00',
  current_sources: [SOURCE],
  incoming_count: 1,
  incoming_sum: '100.00',
  removed: 62,
  added: 0,
  changed: 1,
  large_drop: true,
  source_changed: false,
}

type OpenOptions = {
  comparison?: Comparison
  locale?: 'de' | 'en'
  /** The server asks although the dry run did not: the current snapshot changed since. */
  serverRequires?: boolean
}

async function openDryRun(page: Page, options: OpenOptions = {}) {
  const { comparison, locale = 'de', serverRequires = false } = options
  const copy = locale === 'en' ? en : de
  const job = {
    id: JOB_ID,
    entity_type: 'LEGACY_OPEN_ITEM',
    source_system: SOURCE,
    file_name: 'open_items.csv',
    file_sha256: 'sha-2969',
    status: 'DRY_RUN_DONE',
    mapping: { external_id: 'external_id' },
    options: {},
    totals: {
      rows: 1,
      create: 1,
      update: 0,
      skip: 0,
      error: 0,
      ...(comparison
        ? { open_items_comparison: { ...comparison, current_as_of: '2026-01-16' } }
        : {}),
    },
    created_by: null,
    created_at: new Date().toISOString(),
    applied_at: null,
  }
  const applyBodies: Array<Record<string, unknown>> = []
  const route = (path: string, body: unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body)))

  await route('/api/imports/sources', {
    data: [
      {
        id: 'source-b',
        key: SOURCE,
        label: SOURCE,
        is_default: true,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  })
  await route('/api/imports/templates/LEGACY_OPEN_ITEM', {
    entity_type: 'LEGACY_OPEN_ITEM',
    fields: [],
    csv: 'external_id\n',
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/mapping-profiles?*'), (r) =>
    r.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports'), (r) =>
    r.request().method() === 'POST' ? r.fulfill(json(job, 201)) : r.fallback(),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${JOB_ID}/rows`), (r) =>
    r.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 200 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/imports/${JOB_ID}/apply`), (r) => {
    const body = (r.request().postDataJSON() ?? {}) as Record<string, unknown>
    applyBodies.push(body)
    const asks = serverRequires || Boolean(comparison?.large_drop || comparison?.source_changed)
    return !asks || body.accept_snapshot_replacement === true
      ? r.fulfill(json({ ...job, status: 'APPLIED', applied_at: new Date().toISOString() }))
      : r.fulfill(
          json({ code: 'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION', message: 'confirm' }, 400),
        )
  })

  if (locale === 'en') {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
  }
  await page.goto('/settings/data-import?entity=LEGACY_OPEN_ITEM')
  await page.getByRole('button', { name: copy.source.continue }).first().click()
  await page.setInputFiles('#import-file', {
    name: 'open_items.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('external_id\nOI001\n', 'utf8'),
  })
  await page.getByRole('button', { name: copy.upload.continue }).click()
  await page.getByRole('button', { name: copy.mapping.runDryRun }).click()
  await expect(page.getByRole('heading', { name: copy.dryRun.title })).toBeVisible()
  return { applyBodies }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function openConfirmDialog(page: Page, copy: typeof de) {
  await page.getByRole('button', { name: copy.dryRun.applyImport }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  return { dialog, confirm: dialog.getByRole('button', { name: copy.confirm.confirm }) }
}

test.describe('AUT-2969 open items replacement', () => {
  test('WHEN a one-row file meets 63 items THEN the dry run shows before, after and what drops out (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const flowErrors = trackFlowErrors(page)
    await openDryRun(page, { comparison: ONE_ROW })

    const panel = page.getByTestId('open-items-comparison')
    await expect(panel).toContainText('63 Posten')
    await expect(panel).toContainText(/8\.425,00/)
    await expect(panel).toContainText(/1 Posten, .*100,00/)
    await expect(panel).toContainText(
      fill(de.openItems.delta, { removed: '62', added: '0', changed: '1' }),
    )
    await expect(panel).toContainText(de.openItems.largeDrop)
    await panel.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'open-items-compare-drop-de-375')
    expect(flowErrors.consoleErrors).toEqual([])
  })

  test('WHEN more than half drops out THEN applying needs the confirmation (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { applyBodies } = await openDryRun(page, { comparison: ONE_ROW })

    const { dialog, confirm } = await openConfirmDialog(page, de)
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByText(de.confirm.snapshotReplacementReason)).toBeVisible()
    await shot(page, testInfo, 'open-items-confirm-blocked-de-375')

    const checkbox = dialog.getByRole('checkbox')
    const box = await dialog.locator('label', { has: page.getByRole('checkbox') }).boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    await checkbox.click()
    await confirm.click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).toMatchObject({ accept_snapshot_replacement: true })
  })

  test('WHEN the source system changes THEN the dry run names the old one and asks (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDryRun(page, {
      comparison: {
        ...ONE_ROW,
        current_sources: ['quelle-a'],
        incoming_count: 40,
        removed: 63,
        added: 40,
        changed: 0,
        large_drop: true,
        source_changed: true,
      },
    })

    await expect(page.getByTestId('open-items-comparison')).toContainText(
      fill(de.openItems.sourceChanged, { sources: 'quelle-a' }),
    )
    await shot(page, testInfo, 'open-items-compare-source-de-1280')
    const { confirm } = await openConfirmDialog(page, de)
    await expect(confirm).toBeDisabled()
  })

  test('WHEN the full file is unchanged THEN no confirmation is asked (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { applyBodies } = await openDryRun(page, {
      comparison: {
        ...ONE_ROW,
        incoming_count: 63,
        incoming_sum: '8425.00',
        removed: 0,
        changed: 0,
        large_drop: false,
      },
    })

    await expect(page.getByTestId('open-items-comparison')).not.toContainText(de.openItems.largeDrop)
    await shot(page, testInfo, 'open-items-compare-unchanged-de-1280')
    const { dialog, confirm } = await openConfirmDialog(page, de)
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await confirm.click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).not.toHaveProperty('accept_snapshot_replacement')
  })

  test('WHEN there is no current snapshot THEN no comparison is shown (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openDryRun(page)

    await expect(page.getByTestId('open-items-comparison')).toHaveCount(0)
    await shot(page, testInfo, 'open-items-compare-none-de-375')
  })

  test('WHEN the server refuses a stale dry run THEN the dialog asks for the confirmation (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const { applyBodies } = await openDryRun(page, { serverRequires: true })

    const { dialog, confirm } = await openConfirmDialog(page, de)
    await confirm.click()
    await expect(dialog.getByRole('checkbox')).toBeVisible()
    await expect(confirm).toBeDisabled()
    await expect(page.getByText(deErrors.codes.IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION)).toHaveCount(0)
    await shot(page, testInfo, 'open-items-confirm-server-de-1280')
    await dialog.getByRole('checkbox').click()
    await confirm.click()
    await expect(page.getByRole('heading', { name: de.result.title })).toBeVisible()
    expect(applyBodies.at(-1)).toMatchObject({ accept_snapshot_replacement: true })
  })

  test('WHEN the locale is English THEN comparison and confirmation are English (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDryRun(page, { comparison: ONE_ROW, locale: 'en' })

    await expect(page.getByTestId('open-items-comparison')).toContainText(
      fill(en.openItems.delta, { removed: '62', added: '0', changed: '1' }),
    )
    const { dialog } = await openConfirmDialog(page, en)
    await expect(dialog.getByText(en.confirm.snapshotReplacementHint)).toBeVisible()
    await shot(page, testInfo, 'open-items-confirm-en-1280')
  })
})
