import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuditLog } from '@/api/audit'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'
import { i18n } from '@/lib/i18n'
import { AuditLogsTab } from './AuditLogsTab'
import { auditHistoryHref } from './audit-entity-target'

const mockAuditLogs: AuditLog[] = [
  {
    id: 'audit-1',
    tenantId: 'tenant-123',
    entityType: 'Customer',
    entityId: 'cust-uuid-1',
    action: 'UPDATE',
    actorUserId: 'user-uuid-1',
    actorName: 'Admin User',
    actorRole: 'ADMIN',
    actorType: 'USER',
    requestId: 'req-abc-123',
    source: 'API',
    ipAddress: '192.168.1.100',
    userAgent: 'Mozilla/5.0 Chrome/120',
    before: { first_name: 'John', last_name: 'Doe' },
    after: { first_name: 'Johnny', last_name: 'Doe' },
    diff: { first_name: { before: 'John', after: 'Johnny' } },
    changedFields: ['first_name'],
    redactedFields: ['password'],
    occurredAt: '2026-08-14T10:00:00.000Z',
  },
]

const { useAuditLogsMock } = vi.hoisted(() => ({ useAuditLogsMock: vi.fn() }))
const auditEntityTypes = ['Customer', 'Invoice', 'TenantApiKey']
const defaultAuditResponse = () => ({
  data: { data: mockAuditLogs, meta: { total: 1, page: 1, limit: 20, totalPages: 1 } },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
})

vi.mock('@/api/audit', () => ({
  useAuditLogs: useAuditLogsMock,
  useAuditEntityTypes: () => ({ data: auditEntityTypes }),
}))

vi.mock('@/api/audit-integrity', () => ({
  useAuditIntegrity: () => ({ data: undefined, isLoading: true, isError: false }),
}))

vi.mock('@/api/tenant-members', () => ({
  useTenantMembers: () => ({
    data: {
      data: [{ id: 'm1', userId: 'user-uuid-1', email: 'admin@autocore.test', firstName: 'Ada', lastName: 'Admin' }],
    },
  }),
}))

vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: vi.fn(() => ({
    data: { timezone: 'Europe/Vienna' },
  })),
}))

vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: ({
    data,
    pageCount,
    isError,
    rowBehaviour,
  }: {
    data: AuditLog[]
    pageCount?: number
    isError?: boolean
    rowBehaviour?: { onRowClick?: (row: AuditLog) => void }
  }) => (
    <div data-testid="mock-data-table" data-page-count={pageCount} data-error={isError ? 'true' : 'false'}>
      {data.map((log) => (
        <button key={log.id} type="button" onClick={() => rowBehaviour?.onRowClick?.(log)}>
          {log.entityType} - {log.entityId}
        </button>
      ))}
    </div>
  ),
}))

describe('AuditLogsTab', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    useAuditLogsMock.mockImplementation(defaultAuditResponse)
  })

  function renderAt(url: string) {
    return render(
      <MemoryRouter initialEntries={[url]}>
        <AuditLogsTab />
      </MemoryRouter>,
    )
  }

  it('asks the server for the page, search, sort and filters from the URL (no client-side slicing)', () => {
    renderAt(
      '/settings/audit-logs?page=3&search=RE-2026-0007&sortField=entityId&sortDirection=asc&filter_actor=user-uuid-1&filter_action=UPDATE&filter_from=2026-11-03&filter_to=2026-11-03',
    )

    expect(useAuditLogsMock).toHaveBeenCalledWith({
      page: 3,
      limit: 20,
      search: 'RE-2026-0007',
      sortField: 'entityId',
      sortDirection: 'asc',
      action: 'UPDATE',
      entityType: undefined,
      entityId: undefined,
      actorUserId: 'user-uuid-1',
      startDate: '2026-11-02T23:00:00.000Z',
      endDate: '2026-11-03T22:59:59.999Z',
    })
  })

  it('takes the page count from meta.totalPages so every entry is reachable', () => {
    useAuditLogsMock.mockImplementation(() => ({
      ...defaultAuditResponse(),
      data: { data: mockAuditLogs, meta: { total: 193, page: 1, limit: 20, totalPages: 10 } },
    }))
    renderAt('/settings/audit-logs')

    expect(screen.getByTestId('mock-data-table')).toHaveAttribute('data-page-count', '10')
  })

  // StrictMode replays effects like the dev server does; a filter that is only seeded by an effect gets lost there.
  it('filters from the very first request on a record history link, also in StrictMode', () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={[auditHistoryHref('Invoice', 'RE-1')]}>
          <AuditLogsTab />
        </MemoryRouter>
      </StrictMode>,
    )

    expect(useAuditLogsMock).toHaveBeenCalled()
    for (const [query] of useAuditLogsMock.mock.calls) {
      expect(query).toMatchObject({ entityType: 'Invoice', entityId: 'RE-1' })
    }
    expect(screen.getByRole('combobox', { name: deSettings.auditLogs.filters.entityType })).toHaveTextContent(
      deSettings.auditLogs.entityTypes.Invoice,
    )
    expect(screen.getByLabelText(deSettings.auditLogs.filters.entityId)).toHaveValue('RE-1')
  })

  it('offers the logged entity types with German names and filters the server by the raw type', async () => {
    renderAt('/settings/audit-logs')

    fireEvent.click(screen.getByRole('combobox', { name: deSettings.auditLogs.filters.entityType }))
    expect(await screen.findByRole('option', { name: deSettings.auditLogs.entityTypes.Customer })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: deSettings.auditLogs.entityTypes.TenantApiKey })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'TenantApiKey' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: deSettings.auditLogs.entityTypes.Customer }))
    await waitFor(() => {
      expect(useAuditLogsMock).toHaveBeenLastCalledWith(expect.objectContaining({ entityType: 'Customer' }))
    })
  })

  it('offers the quick ranges and the team members as actors', async () => {
    // 23:30 UTC is already the next day in Vienna.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T23:30:00.000Z') })
    renderAt('/settings/audit-logs')

    fireEvent.click(screen.getByRole('button', { name: deSettings.auditLogs.filters.presets.today }))
    await waitFor(() => {
      expect(useAuditLogsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          startDate: '2026-11-15T23:00:00.000Z',
          endDate: '2026-11-16T22:59:59.999Z',
        }),
      )
    })
    expect(screen.getByRole('button', { name: deSettings.auditLogs.filters.clearRange })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: deSettings.auditLogs.filters.actor })).toBeInTheDocument()
  })

  it('passes a failed load to the table so it can offer a retry', () => {
    useAuditLogsMock.mockImplementation(() => ({ ...defaultAuditResponse(), data: undefined, isError: true }))
    renderAt('/settings/audit-logs')

    expect(screen.getByTestId('mock-data-table')).toHaveAttribute('data-error', 'true')
  })

  it('shows an empty page without rows', () => {
    useAuditLogsMock.mockImplementation(() => ({
      ...defaultAuditResponse(),
      data: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1 } },
    }))
    renderAt('/settings/audit-logs?filter_actor=nobody')

    expect(screen.getByTestId('mock-data-table')).toBeEmptyDOMElement()
  })

  it('renders action filter and audit logs table without a title of its own (AUT-1165)', () => {
    render(
      <MemoryRouter>
        <AuditLogsTab />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: deSettings.tabs.auditLogs })).not.toBeInTheDocument()
    expect(screen.getByTestId('mock-data-table')).toBeInTheDocument()
    expect(screen.getByText('Customer - cust-uuid-1')).toBeInTheDocument()
  })

  it('opens detail Sheet on row click and displays audit context and diff', async () => {
    render(
      <MemoryRouter>
        <AuditLogsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByText('Customer - cust-uuid-1'))

    await waitFor(() => {
      expect(screen.getByText(deSettings.auditLogs.sheet.title)).toBeInTheDocument()
    })

    expect(screen.getByText(deSettings.auditLogs.sheet.targetId.replace('{{id}}', 'cust-uuid-1'))).toBeInTheDocument()
    expect(screen.getByText('14.08.2026, 12:00')).toBeInTheDocument()
    expect(screen.getByText('Admin User')).toBeInTheDocument()
    expect(screen.getByText('req-abc-123')).toBeInTheDocument()
    expect(screen.getByText('Passwort')).toBeInTheDocument()
    expect(screen.getByText('Benutzer')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: deSettings.auditLogs.sheet.diffTable.before })).toBeInTheDocument()
    expect(screen.getByText('Vorname')).toBeInTheDocument()
    expect(screen.getByText('Johnny')).toBeInTheDocument()
    expect(screen.queryByText('first_name')).not.toBeInTheDocument()
  })

  const openSheetFor = async (log: Partial<AuditLog> & Pick<AuditLog, 'entityType'>) => {
    useAuditLogsMock.mockImplementation(() => ({
      ...defaultAuditResponse(),
      data: {
        data: [{ ...mockAuditLogs[0]!, redactedFields: [], ...log }],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      },
    }))
    renderAt('/settings/audit-logs')
    fireEvent.click(screen.getByText(`${log.entityType} - cust-uuid-1`))
    await screen.findByText(deSettings.auditLogs.sheet.title)
  }

  const cellsOfRow = (name: string) =>
    screen
      .getByRole('cell', { name })
      .closest('tr')!
      .querySelectorAll('td')

  it('AUT-3498: lists each changed account mapping of the accounting profile as category, rate, old and new account', async () => {
    const rule = (sourceCategoryKey: string, sourceCategoryLabel: string, revenueAccount: string, buKey?: string) => ({
      sourceCategoryKey,
      sourceCategoryLabel,
      taxMode: 'STANDARD',
      taxRate: '20',
      revenueAccount,
      buKey,
    })
    const unchanged = rule('labor', 'Arbeit', '4000')
    await openSheetFor({
      entityType: 'LegalEntityAccountingProfile',
      diff: {
        mapping_rules: {
          before: [rule('tyres', 'Reifen', '4005'), unchanged],
          after: [rule('tyres', 'Reifen', '4006'), unchanged, rule('fees', 'Gebühren', '4100', '9')],
        },
      },
      changedFields: ['mapping_rules'],
    })

    expect([...cellsOfRow('Reifen 20 %')].map((cell) => cell.textContent)).toEqual(['Reifen 20 %', '4005', '4006'])
    expect([...cellsOfRow('Gebühren 20 %')].map((cell) => cell.textContent)).toEqual(['Gebühren 20 %', '—', '4100 · BU 9'])
    expect(screen.queryByRole('cell', { name: 'Arbeit 20 %' })).not.toBeInTheDocument()
  })

  it('AUT-3498: shows one row when an old profile stores the rate as "20" and the save writes "20.00"', async () => {
    const rule = (sourceCategoryKey: string, revenueAccount: string, taxRate: string) => ({
      sourceCategoryKey,
      sourceCategoryLabel: sourceCategoryKey,
      taxMode: 'STANDARD',
      taxRate,
      revenueAccount,
    })
    await openSheetFor({
      entityType: 'LegalEntityAccountingProfile',
      diff: {
        mapping_rules: {
          before: [rule('Reifen', '4005', '20'), rule('Zubehör', '4000', '20')],
          after: [rule('Reifen', '4006', '20.00'), rule('Zubehör', '4000', '20.00')],
        },
      },
      changedFields: ['mapping_rules'],
    })

    expect([...cellsOfRow('Reifen 20 %')].map((cell) => cell.textContent)).toEqual(['Reifen 20 %', '4005', '4006'])
    expect(screen.queryByRole('cell', { name: /Zubehör/ })).not.toBeInTheDocument()
  })

  it('AUT-3498: names a fixed account category in the UI language, as the profile page does', async () => {
    const rule = (revenueAccount: string) => ({
      sourceCategoryKey: 'manual_line',
      sourceCategoryLabel: 'Manuelle Positionen',
      taxMode: 'STANDARD',
      taxRate: '20.00',
      revenueAccount,
    })
    i18n.addResourceBundle('en', 'settings', enSettings, true, true)
    await i18n.changeLanguage('en')
    try {
      useAuditLogsMock.mockImplementation(() => ({
        ...defaultAuditResponse(),
        data: {
          data: [
            {
              ...mockAuditLogs[0]!,
              entityType: 'LegalEntityAccountingProfile',
              redactedFields: [],
              diff: { mapping_rules: { before: [rule('4005')], after: [rule('4006')] } },
              changedFields: ['mapping_rules'],
            },
          ],
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        },
      }))
      renderAt('/settings/audit-logs')
      fireEvent.click(screen.getByText('LegalEntityAccountingProfile - cust-uuid-1'))

      expect(await screen.findByRole('cell', { name: 'Manual invoice lines 20%' })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('de')
    }
  })

  it('AUT-3498: shows the values of a created and of a deleted margin rule', async () => {
    const snapshot = { id: 'rule-1', tenant_id: 'tenant-123', name: 'Reifen Aufschlag', markup_percent: '20', cost_min: null, rounding: 'NONE' }
    await openSheetFor({ entityType: 'MarginRule', action: 'CREATE', before: null, after: snapshot, diff: null, changedFields: [] })
    expect([...cellsOfRow('Aufschlag (%)')].map((cell) => cell.textContent)).toEqual(['Aufschlag (%)', '—', '20'])
    expect([...cellsOfRow('Rundung')].map((cell) => cell.textContent)).toEqual(['Rundung', '—', 'Keine Rundung'])
    expect(screen.queryByRole('cell', { name: 'EK ab' })).not.toBeInTheDocument()

    cleanup()
    await openSheetFor({ entityType: 'MarginRule', action: 'DELETE', before: snapshot, after: null, diff: null, changedFields: [] })
    expect([...cellsOfRow('Aufschlag (%)')].map((cell) => cell.textContent)).toEqual(['Aufschlag (%)', '20', '—'])
  })

  it('folds technical fields and raw data away instead of listing them as changes', async () => {
    useAuditLogsMock.mockImplementation(() => ({
      ...defaultAuditResponse(),
      data: {
        data: [
          {
            ...mockAuditLogs[0]!,
            entityType: 'VehicleSale',
            diff: { phone: { before: '1', after: '2' }, cost_basis_snapshot: { before: '1', after: '2' }, updatedAt: { before: 'a', after: 'b' } },
            changedFields: ['phone', 'cost_basis_snapshot', 'updatedAt'],
          },
        ],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      },
    }))
    render(
      <MemoryRouter>
        <AuditLogsTab />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByText('VehicleSale - cust-uuid-1'))
    await waitFor(() => expect(screen.getByText(deSettings.auditLogs.sheet.title)).toBeInTheDocument())

    expect(screen.getByText('Fahrzeugverkauf')).toBeInTheDocument()
    expect(screen.getByText('Telefon')).toBeInTheDocument()
    const technical = screen.getByText('Technisch (2)').closest('details')!
    expect(technical).not.toHaveAttribute('open')
    expect(screen.getByText(deSettings.auditLogs.sheet.rawData).closest('details')).not.toHaveAttribute('open')
  })
})
