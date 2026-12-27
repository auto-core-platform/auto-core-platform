import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.unmock('@/components/settings/accounting-export-settings-panel')

import deSettings from '../../../../../locales/de/settings.json'
import { AccountingExportSettingsPanel } from './accounting-export-settings-panel'

const updateProfile = vi.hoisted(() => vi.fn())
const previewExport = vi.hoisted(() => vi.fn())

const data = vi.hoisted(() => {
  const entity = (id: string, name: string) => ({
    id,
    tenant_id: 'tenant-1',
    name,
    country_iso: 'AT',
    is_active: true,
    seller_readiness: { is_ready: true, missing_fields: [] },
  })
  const profile = (id: string) => ({
    id: `profile-${id}`,
    tenant_id: 'tenant-1',
    legal_entity_id: id,
    version: 1,
    is_enabled: false,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-EURO-1',
    chart: 'UGB',
    account_length: 4,
    advisor_number: null,
    client_number: null,
    fiscal_year_start_month: 1,
    default_debtor_account: '2000',
    serializer_params: {},
    serializer_released: false,
    export_missing_fields: [],
    mapping_rules: [],
    required_source_categories: [],
    optional_source_categories: [],
    issuance_unmapped_tax_rates: [],
    mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
  })
  return {
    entities: [entity('le-a', 'Erste GmbH'), entity('le-b', 'Zweite GmbH')],
    profiles: { 'le-a': profile('le-a'), 'le-b': profile('le-b') } as Record<string, unknown>,
    emptyHistory: { data: [], meta: { pageCount: 0, total: 0, page: 1, limit: 10 } },
  }
})

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useLegalEntities: () => ({ data: data.entities, isLoading: false }),
  useAccountingProfile: (id: string) => ({ data: data.profiles[id], isLoading: false }),
  useUpdateAccountingProfile: () => ({ mutateAsync: updateProfile }),
}))
vi.mock('@/api/useFinance', () => ({ useFinanceSettings: () => ({ data: undefined }) }))
vi.mock('@/api/tenant-members', () => ({ useTenantMembers: () => ({ data: undefined }) }))
vi.mock('@/api/useAccountingExports', () => ({
  usePreviewAccountingExport: () => ({ mutateAsync: previewExport, isPending: false }),
  useGenerateAccountingExport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAccountingExports: () => ({ data: data.emptyHistory, isLoading: false }),
  useAccountingExportDetail: () => ({ data: null, isLoading: false }),
  downloadAccountingExportCsv: vi.fn(),
}))

afterEach(cleanup)

describe('Accounting export settings entity switch (AUT-3322)', () => {
  it('sends nothing to the next entity after a profile save for the previous one failed', async () => {
    updateProfile.mockRejectedValue(new Error('offline'))
    const { unmount } = render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )
    const account = deSettings.legalEntities.profile.purchaseExpenseAccount.label
    fireEvent.change(await screen.findByLabelText(account), { target: { value: '5000' } })
    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1), { timeout: 3000 })

    fireEvent.click(screen.getByRole('combobox', { name: deSettings.accountingExport.filters.legalEntity }))
    fireEvent.click(await screen.findByRole('option', { name: 'Zweite GmbH' }))
    await waitFor(() => expect(screen.getByLabelText(account)).toHaveValue(''))
    unmount()

    expect(updateProfile.mock.calls.every(([payload]) => payload.legalEntityId === 'le-a')).toBe(true)
  })

  it('AUT-2896: keeps Generate disabled while the profile shows an invalid account', async () => {
    previewExport.mockResolvedValue({
      legalEntityId: 'le-a',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      profileVersion: 1,
      previewHash: 'hash',
      documentCount: 1,
      rowCount: 1,
      totals: [],
      blockers: [],
      overlaps: [],
      leftOut: { documentCount: 0, grossTotal: '0.00', documents: [] },
      canGenerate: true,
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )
    const texts = deSettings.accountingExport
    fireEvent.change(screen.getByLabelText(texts.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(texts.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: texts.actions.preview }))
    const generate = screen.getByRole('button', { name: texts.actions.generate })
    await waitFor(() => expect(generate).toBeEnabled())

    const account = deSettings.legalEntities.profile.purchaseExpenseAccount.label
    fireEvent.change(screen.getByLabelText(account), { target: { value: '12a' } })

    await waitFor(() => expect(generate).toBeDisabled())
    expect(generate).toHaveAccessibleDescription(texts.generateReason.profileInvalid)
    // Past the autosave debounce, where the save of the valid part reports success.
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(generate).toBeDisabled()
  })
})
