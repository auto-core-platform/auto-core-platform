import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'

import { LegalEntityAccountingProfileForm } from './LegalEntitiesSettingsTab'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'

const rzl = deSettings.legalEntities.profile.rzl

const updateMutateAsync = vi.fn()
let profileFixture: AccountingProfileRecord

vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  return {
    ...actual,
    useAccountingProfile: () => ({ data: profileFixture, isLoading: false }),
    useUpdateAccountingProfile: () => ({ mutateAsync: updateMutateAsync }),
  }
})

const atEntity = {
  id: 'legal-entity-at',
  tenant_id: 'tenant-1',
  name: 'Beispiel GmbH',
  country_iso: 'AT',
  is_active: true,
} as unknown as LegalEntityRecord

function rzlProfile(overrides: Partial<AccountingProfileRecord> = {}): AccountingProfileRecord {
  return {
    id: 'profile-at-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'legal-entity-at',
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
    serializer_params: {
      rzl: {
        firmNumber: 'FN-1',
        steuercodes: { vat20: '20', vat13: null, vat10: null },
      },
    },
    serializer_released: false,
    export_missing_fields: ['steuercode_vat13', 'steuercode_vat10'],
    mapping_rules: [],
    required_source_categories: [],
    optional_source_categories: [],
    issuance_unmapped_tax_rates: [],
    mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
    ...overrides,
  } as AccountingProfileRecord
}

beforeEach(() => {
  profileFixture = rzlProfile()
  updateMutateAsync.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('LegalEntityAccountingProfileForm (RZL)', () => {
  it('AUT-2906: shows no draft-format notice in the RZL profile, the file is the official layout', () => {
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByLabelText(rzl.firmNumber)).toBeInTheDocument()
    expect(screen.queryByTestId('rzl-draft-format-notice')).not.toBeInTheDocument()
    expect(screen.queryByText(/Vorläufiges Format/)).not.toBeInTheDocument()
    for (const settings of [deSettings, enSettings]) {
      expect(settings.legalEntities.profile.rzl).not.toHaveProperty('draft')
    }
  })

  it('shows the RZL configuration with the release toggle disabled while the flag is off', () => {
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByLabelText(rzl.firmNumber)).toHaveValue('FN-1')
    expect(screen.getByLabelText(rzl.steuercode20)).toHaveValue('20')
    expect(screen.getByLabelText(rzl.steuercode13)).toHaveValue('')
    expect(screen.getByRole('checkbox', { name: '' })).toBeDisabled()
    expect(screen.getByText(rzl.notReleased)).toBeInTheDocument()
    expect(
      screen.getByText(
        deSettings.legalEntities.profile.exportMissingLine.replace(
          '{{fields}}',
          `${deSettings.legalEntities.profile.exportMissing.steuercodeVat13}, ${deSettings.legalEntities.profile.exportMissing.steuercodeVat10}`,
        ),
      ),
    ).toBeInTheDocument()
  })

  it('saves the pinned format version and Steuercodes after the suggested codes are applied', async () => {
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    fireEvent.click(screen.getByRole('button', { name: rzl.useSuggested }))

    await waitFor(
      () => {
        expect(updateMutateAsync).toHaveBeenCalled()
      },
      { timeout: 3000 },
    )
    expect(updateMutateAsync.mock.calls[0][0]).toMatchObject({
      legalEntityId: 'legal-entity-at',
      formatVersion: 'RZL-FIBU-IMPORT-EURO-1',
      serializerParams: {
        rzl: {
          firmNumber: 'FN-1',
          steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
        },
      },
    })
  })

  it('AUT-2906: saving a profile stored with the draft format moves it to the official format', async () => {
    profileFixture = rzlProfile({ format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1' })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    fireEvent.click(screen.getByRole('button', { name: rzl.useSuggested }))

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].formatVersion).toBe('RZL-FIBU-IMPORT-EURO-1')
  })

  it('AUT-2430: saves the expense account for incoming bills and keeps other stored serializer keys', async () => {
    profileFixture = rzlProfile({
      serializer_params: {
        roundingAccount: '4900',
        rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: null, vat10: null } },
      },
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    const label = deSettings.legalEntities.profile.purchaseExpenseAccount.label
    expect(screen.getByLabelText(label)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(label), { target: { value: '5000' } })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams).toMatchObject({
      purchaseExpenseAccount: '5000',
      roundingAccount: '4900',
      rzl: { firmNumber: 'FN-1' },
    })
  })

  it('AUT-3274: shows stored cost type accounts and saves a changed one with the others', async () => {
    profileFixture = rzlProfile({
      serializer_params: {
        purchaseCostTypeAccounts: { RENT: '7400' },
        rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: null, vat10: null } },
      },
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    const { fields } = deSettings.legalEntities.profile.costTypeAccounts
    expect(screen.getByLabelText(fields.RENT)).toHaveValue('7400')
    expect(screen.getByLabelText(fields.ENERGY)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(fields.ENERGY), { target: { value: '7200' } })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams.purchaseCostTypeAccounts).toMatchObject({
      RENT: '7400',
      ENERGY: '7200',
      PARTS: null,
    })
  })

  it('AUT-2596: saves both accounts of stock bookings and shows stored values', async () => {
    profileFixture = rzlProfile({
      serializer_params: {
        stockAdjustmentAccount: '3200',
        rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: null, vat10: null } },
      },
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    const stockAccounts = deSettings.legalEntities.profile.stockAccounts
    expect(screen.getByLabelText(stockAccounts.counterLabel)).toHaveValue('3200')
    expect(screen.getByLabelText(stockAccounts.stockLabel)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(stockAccounts.stockLabel), { target: { value: '1100' } })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams).toMatchObject({
      stockAdjustmentStockAccount: '1100',
      stockAdjustmentAccount: '3200',
    })
  })

  it('AUT-2430: shows a stored expense account and does not drop it when another field changes', async () => {
    profileFixture = rzlProfile({
      serializer_params: { purchaseExpenseAccount: '5000', rzl: { firmNumber: 'FN-1' } },
    })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByLabelText(deSettings.legalEntities.profile.purchaseExpenseAccount.label)).toHaveValue('5000')
    fireEvent.click(screen.getByRole('button', { name: rzl.useSuggested }))

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams.purchaseExpenseAccount).toBe('5000')
  })

  it.each([
    ['RZL', 'ACP-RZL-AT-EUR-1'],
    ['BMD', 'ACP-BMD-AT-EUR-1'],
  ])('AUT-2898: saves rounding account and Steuercode of an %s profile and clears an emptied one', async (_name, profileCode) => {
    profileFixture = rzlProfile({ profile_code: profileCode, serializer_params: { roundingSteuercode: '0' } })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    const rounding = deSettings.legalEntities.profile.rounding
    expect(screen.getByLabelText(rounding.steuercodeLabel)).toHaveValue('0')
    fireEvent.change(screen.getByLabelText(rounding.accountLabel), { target: { value: '4900' } })
    fireEvent.change(screen.getByLabelText(rounding.steuercodeLabel), { target: { value: '' } })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams).toMatchObject({
      roundingAccount: '4900',
      roundingSteuercode: null,
    })
  })

  it('AUT-2898: a DATEV profile has the rounding account but no Steuercode', () => {
    profileFixture = rzlProfile({ profile_code: 'ACP-DATEV-DE-EUR-1', serializer_params: { roundingAccount: '4900' } })
    render(<LegalEntityAccountingProfileForm entity={{ ...atEntity, country_iso: 'DE' }} />)

    const rounding = deSettings.legalEntities.profile.rounding
    expect(screen.getByLabelText(rounding.accountLabel)).toHaveValue('4900')
    expect(screen.queryByLabelText(rounding.steuercodeLabel)).not.toBeInTheDocument()
  })

  it('AUT-4550: saves the account of money paid for buyers', async () => {
    profileFixture = rzlProfile({ profile_code: 'ACP-DATEV-DE-EUR-1', serializer_params: { roundingAccount: '4900' } })
    updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
    render(<LegalEntityAccountingProfileForm entity={{ ...atEntity, country_iso: 'DE' }} />)

    fireEvent.change(screen.getByLabelText(deSettings.legalEntities.profile.rounding.passThroughLabel), {
      target: { value: '1590' },
    })

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled(), { timeout: 3000 })
    expect(updateMutateAsync.mock.calls[0][0].serializerParams).toMatchObject({
      passThroughAccount: '1590',
      roundingAccount: '4900',
    })
  })

  it('AUT-2898: focuses the rounding account when a blocker link targets it', () => {
    window.location.hash = '#profile-rounding-account'
    try {
      render(<LegalEntityAccountingProfileForm entity={atEntity} />)
      expect(screen.getByLabelText(deSettings.legalEntities.profile.rounding.accountLabel)).toHaveFocus()
    } finally {
      window.location.hash = ''
    }
  })

  it('AUT-1310/AUT-2599: shows the accounting system as a selection and no technical details block', () => {
    const profile = deSettings.legalEntities.profile
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByRole('combobox', { name: profile.fields.system })).toHaveTextContent(profile.system.options.rzl)
    expect(screen.queryByTestId('profile-technical-details')).not.toBeInTheDocument()
    expect(screen.queryByText('ACP-RZL-AT-EUR-1')).not.toBeInTheDocument()
  })

  it('AUT-1310: explains in plain language why a BMD profile cannot export yet', () => {
    const profile = deSettings.legalEntities.profile
    profileFixture = rzlProfile({ profile_code: 'ACP-BMD-AT-EUR-1', format_version: 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1' })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByRole('combobox', { name: profile.fields.system })).toHaveTextContent(profile.system.options.bmd)
    expect(
      screen.getByText(profile.unsupported.lead.replace('{{reason}}', profile.unsupported.bmd)),
    ).toBeInTheDocument()
  })

  it('AUT-1310: names a missing system choice and a country mismatch instead of developer terms', () => {
    const profile = deSettings.legalEntities.profile
    profileFixture = rzlProfile({ profile_code: null, format_version: null })
    const { unmount } = render(<LegalEntityAccountingProfileForm entity={atEntity} />)
    expect(
      screen.getByText(profile.unsupported.lead.replace('{{reason}}', profile.unsupported.none)),
    ).toBeInTheDocument()
    unmount()

    profileFixture = rzlProfile({ profile_code: 'ACP-DATEV-DE-EUR-1', format_version: 'EXTF-700-Buchungsstapel-13' })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)
    expect(
      screen.getByText(profile.unsupported.lead.replace('{{reason}}', profile.unsupported.countryDatev)),
    ).toBeInTheDocument()
  })

  it('AUT-1310: the settings copy has no developer terms or ticket numbers (DE/EN)', () => {
    for (const settings of [deSettings, enSettings]) {
      const copy = JSON.stringify(settings.legalEntities.profile)
      expect(copy).not.toMatch(/serializer/i)
      expect(copy).not.toMatch(/AUT-\d+/)
    }
  })

  it('enables the release toggle when the platform flag is on', () => {
    profileFixture = rzlProfile({
      serializer_released: true,
      export_missing_fields: [],
      serializer_params: {
        rzl: {
          firmNumber: 'FN-1',
          steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
        },
      },
    })
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByRole('checkbox', { name: '' })).toBeEnabled()
    expect(screen.queryByText(rzl.notReleased)).not.toBeInTheDocument()
    expect(screen.queryByText(/Wird nur vom RZL-CSV-Export|In dieser Umgebung freigegeben/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Für den Export fehlt/)).not.toBeInTheDocument()
  })

  it('AUT-901: shows no multi-sentence help paragraph under the mappings section, the guidance opens behind the info icon', () => {
    const mappings = deSettings.legalEntities.profile.mappings
    render(<LegalEntityAccountingProfileForm entity={atEntity} />)

    expect(screen.getByText(mappings.title)).toBeInTheDocument()
    expect(screen.queryByText(mappings.description)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: mappings.infoAria }))
    expect(screen.getByText(mappings.description)).toBeInTheDocument()
  })
})
