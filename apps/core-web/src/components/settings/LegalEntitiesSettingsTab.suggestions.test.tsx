import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'

import { LegalEntityAccountingProfileForm } from './LegalEntitiesSettingsTab'
import deSettings from '../../../../../locales/de/settings.json'

const mappings = deSettings.legalEntities.profile.mappings
const updateMutateAsync = vi.fn()
let profileFixture: AccountingProfileRecord

vi.mock('@/access/use-access', () => ({ useAccess: () => ({ permissions: new Set() }) }))
vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  return {
    ...actual,
    useAccountingProfile: () => ({ data: profileFixture, isLoading: false }),
    useAccountingProfiles: () => [],
    useLegalEntities: () => ({ data: [] }),
    useUpdateAccountingProfile: () => ({ mutateAsync: updateMutateAsync }),
  }
})

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))

const entity = {
  id: 'le-1',
  tenant_id: 'tenant-1',
  name: 'Beispiel GmbH',
  country_iso: 'AT',
  is_active: true,
} as unknown as LegalEntityRecord

const category = (key: string, label: string, suggestedRevenueAccount: string | null) => ({
  key,
  label,
  taxMode: 'STANDARD' as const,
  taxRate: '20.00',
  suggestedRevenueAccount,
})

function buildProfile(overrides: Partial<AccountingProfileRecord> = {}): AccountingProfileRecord {
  return {
    id: 'p-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'le-1',
    version: 1,
    is_enabled: false,
    profile_code: 'ACP-DATEV-DE-EUR-1',
    format_version: null,
    chart: null,
    account_length: 4,
    advisor_number: '1',
    client_number: '1',
    fiscal_year_start_month: 1,
    default_debtor_account: '1400',
    serializer_params: {},
    serializer_released: false,
    export_missing_fields: [],
    mapping_rules: [],
    required_source_categories: [
      category('revenue_group:1', 'Teile', '4000'),
      category('revenue_group:2', 'Reifen', '4099'),
      category('labor', 'Arbeit', null),
    ],
    optional_source_categories: [],
    issuance_unmapped_tax_rates: [],
    mapping_readiness: {
      is_ready: false,
      missing_fields: ['mapping_rules'],
      unmapped_categories: ['revenue_group:1', 'revenue_group:2', 'labor'],
    },
    ...overrides,
  } as AccountingProfileRecord
}

beforeEach(() => {
  profileFixture = buildProfile()
  updateMutateAsync.mockReset()
})
afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('LegalEntityAccountingProfileForm revenue account suggestions', () => {
  it('names the rows without revenue account and marks them as missing', () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(
      screen.getByText(
        `Fehlend: ${mappings.missingNamed_other.replace('{{count}}', '3')}`,
        { exact: false },
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Teile, Reifen/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: mappings.open })).toHaveAttribute('href', '#profile-mappings')
    expect(screen.getAllByText(new RegExp(`^${mappings.rowMissing}`))).toHaveLength(3)
    expect(screen.getByText(/Vorschlag: 4000/)).toBeInTheDocument()
  })

  it('fills only empty fields with the suggestions in one click and saves', async () => {
    profileFixture = buildProfile({
      mapping_rules: [
        {
          sourceCategoryKey: 'revenue_group:2',
          sourceCategoryLabel: 'Reifen',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          revenueAccount: '4711',
          taxTreatment: 'automatic',
          buKey: null,
        },
      ],
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    fireEvent.click(screen.getByRole('button', { name: mappings.applySuggested }))

    const inputs = screen.getAllByLabelText(mappings.revenueAccount)
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['4000', '4711', ''])
    expect(screen.getByText(/Fehlend: Erlöskonto bei 1 Gruppe/)).toBeInTheDocument()

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    const saved = updateMutateAsync.mock.calls[0][0].mappingRules as Array<{
      sourceCategoryKey: string
      revenueAccount: string
    }>
    expect(saved.map((rule) => [rule.sourceCategoryKey, rule.revenueAccount]).sort()).toEqual([
      ['revenue_group:1', '4000'],
      ['revenue_group:2', '4711'],
    ])
  })

  it('disables the apply button when no suggestion is left to apply', () => {
    profileFixture = buildProfile({
      required_source_categories: [category('labor', 'Arbeit', null)],
    })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(screen.getByRole('button', { name: mappings.applySuggested })).toBeDisabled()
  })

  it('lists the other country rates for labor as optional rows that save without being required', async () => {
    profileFixture = buildProfile({
      required_source_categories: [category('labor', 'Arbeit', null)],
      optional_source_categories: [
        { ...category('labor', 'Arbeit', null), taxRate: '10.00' },
        { ...category('labor', 'Arbeit', null), taxRate: '0.00' },
      ],
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(screen.getAllByLabelText(mappings.revenueAccount)).toHaveLength(3)
    expect(screen.getAllByText(/^Fehlend: /)).toHaveLength(1)
    // Only the required 20 % row is marked as missing; the optional rates are not.
    expect(screen.getAllByText(new RegExp(`^${mappings.rowMissing}`))).toHaveLength(1)
    const [required, optional] = screen.getAllByLabelText(mappings.revenueAccount)
    expect(required).toHaveAttribute('aria-invalid', 'true')
    expect(optional).toHaveAttribute('aria-invalid', 'false')

    fireEvent.change(screen.getAllByLabelText(mappings.revenueAccount)[1], {
      target: { value: '4100' },
    })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    const saved = updateMutateAsync.mock.calls[0][0].mappingRules as Array<{
      sourceCategoryKey: string
      taxRate: string
      revenueAccount: string
    }>
    expect(saved.map((rule) => [rule.sourceCategoryKey, rule.taxRate, rule.revenueAccount])).toEqual([
      ['labor', '10.00', '4100'],
    ])
  })
})

describe('AUT-4866: special tax cases', () => {
  const free = (key: string) => ({ ...category(key, key, null), taxRate: '0.00' })
  const taxCases = ['IC_SUPPLY', 'REVERSE_CHARGE', 'EXPORT', 'THIRD_COUNTRY_SERVICE'].map((name) => free(`tax_case:${name}`))
  const group = () => screen.getByRole('region', { name: mappings.specialTaxCases })
  const rowNames = () =>
    within(group())
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0].textContent)

  it('lists every optional row without a required one in an optional group, tax cases first and none as missing', () => {
    profileFixture = buildProfile({
      required_source_categories: [category('labor', 'Arbeit', '8400')],
      optional_source_categories: [
        { ...category('labor', 'Arbeit', null), taxRate: '10.00' },
        category('core_charge', 'x', null),
        category('core_refund', 'x', null),
        category('altteil_vat', 'x', null),
        ...taxCases,
      ],
    })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    const names = mappings.fixedCategories
    expect(rowNames()).toEqual([
      names.taxCaseIcSupply,
      names.taxCaseReverseCharge,
      names.taxCaseExport,
      names.taxCaseThirdCountryService,
      names.core_charge,
      names.core_refund,
      names.altteil_vat,
    ])
    expect(within(group()).getByText(mappings.optional)).toBeInTheDocument()
    expect(within(group()).queryByText(mappings.rowMissing)).not.toBeInTheDocument()
  })

  it('shows no group when the API offers no such row', () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(screen.queryByText(mappings.specialTaxCases)).not.toBeInTheDocument()
  })

  it('saves the account of a tax case under its own key', async () => {
    profileFixture = buildProfile({ optional_source_categories: taxCases })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    fireEvent.change(within(group()).getAllByLabelText(mappings.revenueAccount)[0], { target: { value: '8125' } })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].mappingRules).toEqual([
      expect.objectContaining({ sourceCategoryKey: 'tax_case:IC_SUPPLY', taxRate: '0.00', revenueAccount: '8125' }),
    ])
  })

  it('focuses the row a link points to', () => {
    window.location.hash = '#mapping-rev-tax_case:REVERSE_CHARGE:STANDARD:0.00'
    profileFixture = buildProfile({ optional_source_categories: taxCases })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(within(group()).getAllByLabelText(mappings.revenueAccount)[1]).toHaveFocus()
  })
})
