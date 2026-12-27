import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import { i18n } from '@/lib/i18n'

import { LegalEntityAccountingProfileForm } from './LegalEntitiesSettingsTab'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'

const de = deSettings.legalEntities.profile.customerPayments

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

const entity = {
  id: 'legal-entity-at',
  tenant_id: 'tenant-1',
  name: 'Beispiel GmbH',
  country_iso: 'AT',
  is_active: true,
} as unknown as LegalEntityRecord

function profile(serializerParams: Record<string, unknown>): AccountingProfileRecord {
  return {
    id: 'profile-at-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'legal-entity-at',
    version: 1,
    is_enabled: false,
    profile_code: 'ACP-BMD-AT-EUR-1',
    format_version: 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1',
    chart: 'UGB',
    account_length: 4,
    advisor_number: null,
    client_number: null,
    fiscal_year_start_month: 1,
    default_debtor_account: '2000',
    serializer_params: serializerParams,
    serializer_released: false,
    export_missing_fields: [],
    mapping_rules: [],
    required_source_categories: [],
    optional_source_categories: [],
    issuance_unmapped_tax_rates: [],
    mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
  } as unknown as AccountingProfileRecord
}

const sourceField = () => screen.getByRole('combobox', { name: de.sourceLabel })

beforeEach(() => {
  profileFixture = profile({})
  updateMutateAsync.mockReset()
  updateMutateAsync.mockImplementation(async () => ({ ...profileFixture, version: 2 }))
})

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

describe('AUT-4531: customer payment settings', () => {
  it('has no default for the payment source and hides the bank account until ACP is chosen', () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(sourceField()).toHaveTextContent(de.placeholder)
    expect(screen.queryByLabelText(de.paymentAccountLabel)).not.toBeInTheDocument()
    expect(screen.getByLabelText(de.offsetAccountLabel)).toHaveValue('')
  })

  it('saves the chosen source and both accounts', async () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    fireEvent.click(sourceField())
    fireEvent.click(await screen.findByRole('option', { name: de.sources.ACP }))
    fireEvent.change(screen.getByLabelText(de.paymentAccountLabel), { target: { value: '2800' } })
    fireEvent.change(screen.getByLabelText(de.offsetAccountLabel), { target: { value: '3690' } })

    await waitFor(
      () =>
        expect(updateMutateAsync.mock.lastCall?.[0].serializerParams).toMatchObject({
          customerPaymentSource: 'ACP',
          customerPaymentAccount: '2800',
          customerOffsetAccount: '3690',
        }),
      { timeout: 3000 },
    )
  })

  it('shows no bank account when payments come from the bank statement', () => {
    profileFixture = profile({ customerPaymentSource: 'BANK_STATEMENT', customerOffsetAccount: '3690' })
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    expect(sourceField()).toHaveTextContent(de.sources.BANK_STATEMENT)
    expect(screen.queryByLabelText(de.paymentAccountLabel)).not.toBeInTheDocument()
    expect(screen.getByLabelText(de.offsetAccountLabel)).toHaveValue('3690')
  })

  it('marks an account that is not a number', () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    fireEvent.change(screen.getByLabelText(de.offsetAccountLabel), { target: { value: '36a' } })

    expect(screen.getByLabelText(de.offsetAccountLabel)).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows the settings in English', async () => {
    i18n.addResourceBundle('en', 'settings', enSettings, true, true)
    await i18n.changeLanguage('en')
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    const en = enSettings.legalEntities.profile.customerPayments
    expect(screen.getByRole('combobox', { name: en.sourceLabel })).toHaveTextContent(en.placeholder)
  })
})
