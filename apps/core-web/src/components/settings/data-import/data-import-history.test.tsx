import * as React from 'react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { ImportJobListItem } from '@/api/imports'
import * as importsApi from '@/api/imports'
import { useTenantMembers } from '@/api/tenant-members'
import * as authRole from '@/features/actions/use-action-access'

import { changeUiLanguage } from '@/lib/i18n'
import deCommon from '../../../../../../locales/de/common.json'
import deEnums from '../../../../../../locales/de/enums.json'
import deSettings from '../../../../../../locales/de/settings.json'
import enCommon from '../../../../../../locales/en/common.json'
import enSettings from '../../../../../../locales/en/settings.json'

import { DataImportHistoryView } from './data-import-history-view'

const di = deSettings.dataImport
const originalInnerWidth = window.innerWidth

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/api/imports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/imports')>()
  return {
    ...actual,
    useImportJobs: vi.fn(),
    useCancelImportJob: vi.fn(),
    downloadImportErrorRowsCsv: vi.fn(),
  }
})
vi.mock('@/api/tenant-members', () => ({ useTenantMembers: vi.fn() }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: vi.fn() }))

const jobs: ImportJobListItem[] = [
  {
    id: 'job-2',
    status: 'DRY_RUN_DONE',
    entity_type: 'VEHICLE',
    source_system: 'synthetic_erp',
    file_name: 'vehicles.csv',
    totals: { create: 2, update: 0, skip: 1, error: 0 },
    created_by: null,
    created_by_name: null,
    created_at: '2026-01-02T00:00:00.000Z',
    applied_at: null,
    undoable: false,
    cancellable: false,
    is_current_snapshot: false,
  },
  {
    id: 'job-1',
    status: 'APPLIED',
    entity_type: 'CUSTOMER',
    source_system: 'synthetic_erp',
    file_name: 'customers.csv',
    totals: { create: 1, update: 0, skip: 0, error: 0 },
    created_by: 'user-1',
    created_by_name: 'Anna Huber',
    created_at: '2026-01-01T00:00:00.000Z',
    applied_at: '2026-01-01T01:00:00.000Z',
    undoable: true,
    cancellable: false,
    is_current_snapshot: false,
  },
]

function renderHistory(
  role: FixtureRole = 'ADMIN',
  jobsQueryResult: {
    data?: { data: ImportJobListItem[]; meta: { total: number; page: number; limit: number } }
    isLoading: boolean
    isError: boolean
  } = {
    data: { data: jobs, meta: { total: 2, page: 1, limit: 20 } },
    isLoading: false,
    isError: false,
  },
) {
  ;(authRole.useActionAccess as Mock).mockReturnValue(accessForRole(role))
  ;(importsApi.useImportJobs as Mock).mockReturnValue(jobsQueryResult)
  ;(importsApi.useCancelImportJob as Mock).mockReturnValue({ mutate: vi.fn() })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(DataImportHistoryView, { onOpenJob: vi.fn() }),
      ),
    ),
  )
}

describe('DataImportHistoryView', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    cleanup()
    setViewportWidth(originalInnerWidth)
  })

  it('renders localized status and entity labels, never raw enum values', async () => {
    renderHistory()

    expect(await screen.findByText(deEnums.status.APPLIED)).toBeInTheDocument()
    expect(screen.getByText(deEnums.status.DRY_RUN_DONE)).toBeInTheDocument()
    expect(screen.getByText(deEnums.importEntityType.CUSTOMER)).toBeInTheDocument()
    expect(screen.getByText(deEnums.importEntityType.VEHICLE)).toBeInTheDocument()

    expect(screen.queryByText('APPLIED')).toBeNull()
    expect(screen.queryByText('DRY_RUN_DONE')).toBeNull()
    expect(screen.queryByText('CUSTOMER')).toBeNull()
    expect(screen.queryByText('VEHICLE')).toBeNull()
    expect(screen.queryByText(di.history.description)).toBeNull()
  })

  it('WHEN an open-item import had error rows THEN the history says Nicht übernommen with the reason, and only jobs the server flags show Aktueller Stand', async () => {
    const openItem = (
      id: string,
      error: number,
      isCurrent: boolean,
      createdAt: string,
    ): ImportJobListItem => ({
      ...jobs[1],
      id,
      entity_type: 'LEGACY_OPEN_ITEM',
      file_name: `${id}.csv`,
      totals: { create: 2, update: 0, skip: 0, error },
      is_current_snapshot: isCurrent,
      created_at: createdAt,
    })
    renderHistory('ADMIN', {
      data: {
        data: [
          openItem('failed-run', 1, false, '2026-01-04T00:00:00.000Z'),
          openItem('entity-two-run', 0, true, '2026-01-03T00:00:00.000Z'),
          openItem('entity-one-run', 0, true, '2026-01-02T00:00:00.000Z'),
          openItem('older-run', 0, false, '2026-01-01T00:00:00.000Z'),
        ],
        meta: { total: 4, page: 1, limit: 20 },
      },
      isLoading: false,
      isError: false,
    })

    expect(await screen.findByText(di.history.notApplied)).toBeInTheDocument()
    expect(screen.getByTestId('import-not-applied-reason')).toHaveTextContent(
      di.dryRun.snapshotBlocked.reason,
    )
    expect(screen.getAllByText(deEnums.status.APPLIED)).toHaveLength(3)
    expect(screen.getAllByText(di.history.currentSnapshot)).toHaveLength(2)
  })

  it('WHEN an import is partially undone THEN the history says how many records are open (DE/EN)', async () => {
    renderHistory('ADMIN', {
      data: {
        data: [{ ...jobs[1], status: 'PARTIALLY_UNDONE', undo_open: 2 }],
        meta: { total: 1, page: 1, limit: 20 },
      },
      isLoading: false,
      isError: false,
    })

    expect(await screen.findByText('Teilweise rückgängig (2 offen)')).toBeInTheDocument()
    expect(enSettings.dataImport.history.partiallyUndone).toBe('Partially undone ({{open}} open)')
  })

  it('WHEN an import run by a known user is listed THEN the user column shows that user name', async () => {
    renderHistory()

    expect(await screen.findByText('customers.csv')).toBeInTheDocument()
    expect(screen.getByText('vehicles.csv')).toBeInTheDocument()
    expect(
      screen.getByText(
        di.history.totals
          .replace('{{create}}', '1')
          .replace('{{update}}', '0')
          .replace('{{skip}}', '0')
          .replace('{{error}}', '0'),
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Anna Huber')).toBeInTheDocument()
  })

  it('WHEN the tenant has more than 100 members THEN names come from the history response and no member list is requested', async () => {
    renderHistory()

    expect(await screen.findByText('Anna Huber')).toBeInTheDocument()
    expect(vi.mocked(useTenantMembers)).not.toHaveBeenCalled()
  })

  it('WHEN the importing user was deleted THEN the column shows Unbekannt (DE) / Unknown (EN)', async () => {
    renderHistory()

    expect(await screen.findByText('Unbekannt')).toBeInTheDocument()
    expect(di.history.anonymousUser).toBe('Unbekannt')
    expect(enSettings.dataImport.history.anonymousUser).toBe('Unknown')
  })

  it('WHEN the Verlauf page loads THEN there is no console error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderHistory()

    expect(await screen.findByText('customers.csv')).toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  // Regression AUT-955: pager rendered "Seite 1 von -1" with Weiter enabled while loading.
  it('WHEN Verlauf is opened and jobsQuery.data is still missing THEN the pager does not show "Seite 1 von -1" and Weiter is disabled', () => {
    renderHistory('ADMIN', { data: undefined, isLoading: true, isError: false })

    expect(screen.queryByText('-1')).toBeNull()
    expect(screen.getByRole('button', { name: deCommon.dataTable.next })).toBeDisabled()
  })

  it('WHEN the query returns a positive total THEN the pager shows "Seite 1 von N" and job rows are listed', async () => {
    renderHistory('ADMIN', {
      data: { data: jobs, meta: { total: 45, page: 1, limit: 20 } },
      isLoading: false,
      isError: false,
    })

    expect(await screen.findByText('customers.csv')).toBeInTheDocument()
    expect(screen.getByText('vehicles.csv')).toBeInTheDocument()
    expect(screen.getByText(deCommon.dataTable.page)).toBeInTheDocument()
    expect(screen.getByText(deCommon.dataTable.of)).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deCommon.dataTable.next })).toBeEnabled()
  })

  it('WHEN the query returns total 0 THEN an empty state is shown and Weiter is disabled', async () => {
    renderHistory('ADMIN', {
      data: { data: [], meta: { total: 0, page: 1, limit: 20 } },
      isLoading: false,
      isError: false,
    })

    expect(await screen.findByText(di.history.empty)).toBeInTheDocument()
    expect(screen.queryByText('-1')).toBeNull()
    expect(screen.queryByText('0')).toBeNull()
    expect(screen.getByRole('button', { name: deCommon.dataTable.next })).toBeDisabled()
  })

  it('WHEN the same tab is opened at 375px in EN THEN the translated pager follows the same rules (no "-1", Next disabled until a real count exists)', async () => {
    setViewportWidth(375)
    await changeUiLanguage('en')

    const { rerender } = renderHistory('ADMIN', {
      data: undefined,
      isLoading: true,
      isError: false,
    })

    expect(screen.queryByText('-1')).toBeNull()
    expect(screen.getByRole('button', { name: enCommon.dataTable.next })).toBeDisabled()

    ;(importsApi.useImportJobs as Mock).mockReturnValue({
      data: { data: jobs, meta: { total: 45, page: 1, limit: 20 } },
      isLoading: false,
      isError: false,
    })
    rerender(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
          React.createElement(DataImportHistoryView, { onOpenJob: vi.fn() }),
        ),
      ),
    )

    expect(await screen.findByText('customers.csv')).toBeInTheDocument()
    expect(screen.getByText(enCommon.dataTable.page)).toBeInTheDocument()
    expect(screen.getByText(enCommon.dataTable.of)).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enCommon.dataTable.next })).toBeEnabled()
  })
})
