import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { fetchWithAuth } from '@/api/client'
import { formatNumber } from '@/lib/format'
import { changeUiLanguage } from '@/lib/i18n'
import deErrors from '../../../../../../locales/de/errors.json'
import enErrors from '../../../../../../locales/en/errors.json'
import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'

import { DataImportFailedReasons } from './data-import-failed-reasons'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const de = deSettings.dataImport.result

function job(overrides: Partial<ImportJob>): ImportJob {
  return {
    id: 'job-1',
    entity_type: 'LABOR_OPERATION',
    status: 'APPLIED',
    applied_at: '2027-01-02T00:00:00.000Z',
    totals: { rows: 3, create: 0, update: 0, skip: 0, error: 3 },
    ...overrides,
  } as ImportJob
}

function renderReasons(value: ImportJob) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataImportFailedReasons job={value} />
    </QueryClientProvider>,
  )
}

const reasons = [
  { code: 'IMPORT_BRAND_CONFLICT', field: 'make', count: 2000 },
  { code: 'IMPORT_DUPLICATE_VALUE', field: 'code', count: 1 },
]

describe('DataImportFailedReasons', () => {
  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await changeUiLanguage('de')
  })

  it('lists each reason with its field and row count (DE)', async () => {
    await changeUiLanguage('de')
    renderReasons(job({ failed_reasons: reasons }))

    expect(screen.getByRole('heading', { name: de.reasonsTitle })).toBeInTheDocument()
    const items = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(items).toEqual([
      `${deErrors.codes.IMPORT_BRAND_CONFLICT} (Marke)2.000 Zeilen`,
      `${deErrors.codes.IMPORT_DUPLICATE_VALUE} (AW-Code)1 Zeile`,
    ])
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('lists them in English', async () => {
    await changeUiLanguage('en')
    renderReasons(job({ failed_reasons: [reasons[0]] }))

    expect(screen.getByRole('heading', { name: enSettings.dataImport.result.reasonsTitle })).toBeInTheDocument()
    expect(screen.getByRole('listitem').textContent).toBe(`${enErrors.codes.IMPORT_BRAND_CONFLICT} (Make)${formatNumber(2000)} rows`)
  })

  it('names the file column where the import type has no field labels', () => {
    renderReasons(
      job({
        entity_type: 'LABOR_PACKAGE',
        mapping: { version: 'Version', line_no: 'Position' },
        failed_reasons: [
          { code: 'IMPORT_DUPLICATE_VALUE', field: 'version', count: 2 },
          { code: 'IMPORT_DUPLICATE_VALUE', field: 'line_no', count: 1 },
        ],
      }),
    )

    const [first, second] = screen.getAllByRole('listitem')
    expect(first).toHaveTextContent('(Version)')
    expect(second).toHaveTextContent('(Position)')
  })

  it('reads the job once when the apply response did not group the rows', async () => {
    await changeUiLanguage('de')
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      json: async () => job({ failed_reasons: [reasons[1]] }),
    } as Response)
    renderReasons(job({}))

    expect(await screen.findByRole('listitem')).toHaveTextContent(deErrors.codes.IMPORT_DUPLICATE_VALUE)
    expect(fetchWithAuth).toHaveBeenCalledExactlyOnceWith('/api/imports/job-1')
  })

  it('says so when the reasons cannot be read', async () => {
    await changeUiLanguage('de')
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as Response)
    renderReasons(job({}))

    expect(await screen.findByText(/.+/, { selector: 'p.text-destructive' })).toBeInTheDocument()
  })

  it.each([
    ['no row failed', job({ totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 } })],
    ['the import still runs', job({ status: 'APPLYING' })],
    ['the list is empty', job({ failed_reasons: [] })],
  ])('shows nothing when %s', (_name, value) => {
    renderReasons(value)

    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
