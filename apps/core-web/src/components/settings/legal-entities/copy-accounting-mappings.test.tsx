import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LegalEntityAccountingProfileForm } from '../LegalEntitiesSettingsTab'

const state = vi.hoisted(() => ({
  role: 'ADMIN',
  entities: [] as unknown[],
  profiles: {} as Record<string, unknown>,
  save: vi.fn(),
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role as never) }
})
vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useLegalEntities: () => ({ data: state.entities }),
  useAccountingProfile: (id: string) => ({ data: state.profiles[id], isLoading: false }),
  useAccountingProfiles: (ids: string[]) => ids.map((id) => ({ data: state.profiles[id] })),
  useUpdateAccountingProfile: () => ({ mutateAsync: state.save }),
}))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))

registerGermanUiForTests()

const entity = (id: string, name: string, country_iso = 'AT', tenant_id = 't1') =>
  ({ id, name, country_iso, tenant_id, is_active: true }) as unknown as LegalEntityRecord

const rule = (sourceCategoryKey: string, revenueAccount: string) => ({
  sourceCategoryKey,
  sourceCategoryLabel: sourceCategoryKey,
  taxMode: 'STANDARD' as const,
  taxRate: '20.00',
  revenueAccount,
  taxTreatment: 'automatic' as const,
  buKey: null,
})

const profile = (overrides: Partial<AccountingProfileRecord>) =>
  ({
    version: 1,
    is_enabled: false,
    profile_code: 'ACP-BMD-AT-EUR-1',
    format_version: null,
    chart: null,
    account_length: null,
    advisor_number: null,
    client_number: null,
    fiscal_year_start_month: null,
    default_debtor_account: null,
    serializer_params: {},
    export_missing_fields: [],
    mapping_rules: [],
    issuance_unmapped_tax_rates: ['20.00'],
    required_source_categories: [],
    optional_source_categories: [],
    mapping_readiness: {
      is_ready: false,
      missing_fields: ['account_length', 'default_debtor_account', 'mapping_rules'],
      unmapped_categories: [],
    },
    ...overrides,
  }) as AccountingProfileRecord

const second = entity('second', 'Zweite GmbH')
const buttonName = 'Zuordnungen von Default Workshop übernehmen'

beforeEach(() => {
  state.role = 'ADMIN'
  state.entities = [
    entity('first', 'Default Workshop'),
    second,
    entity('german', 'Deutsche GmbH', 'DE'),
    entity('foreign', 'Fremde GmbH', 'AT', 't2'),
    entity('empty', 'Leere GmbH'),
  ]
  const source = profile({
    account_length: 4,
    default_debtor_account: '2000',
    advisor_number: '111',
    client_number: '222',
    mapping_rules: [rule('labor', '4000'), rule('manual_line', '4010')],
  })
  state.profiles = {
    first: source,
    german: source,
    foreign: source,
    empty: profile({}),
    second: profile({ advisor_number: '999', mapping_rules: [rule('labor', '1'), rule('core_charge', '4200')] }),
  }
  state.save.mockReset().mockResolvedValue(profile({ version: 2 }))
})
afterEach(() => cleanup())

describe('take over accounting mappings from another company (AUT-3399)', () => {
  it('offers only companies of the same tenant and country that have mappings', () => {
    render(<LegalEntityAccountingProfileForm entity={second} />)
    expect(screen.getByRole('button', { name: buttonName })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Deutsche|Fremde|Leere/ })).not.toBeInTheDocument()
  })

  it('saves mappings, account length and collective account, but not advisor or client number', async () => {
    render(<LegalEntityAccountingProfileForm entity={second} />)
    fireEvent.click(screen.getByRole('button', { name: buttonName }))

    await waitFor(() => expect(state.save).toHaveBeenCalled(), { timeout: 3000 })
    const sent = state.save.mock.calls[0][0]
    expect(sent).toMatchObject({
      legalEntityId: 'second',
      accountLength: 4,
      defaultDebtorAccount: '2000',
      advisorNumber: '999',
      clientNumber: '',
    })
    expect(
      sent.mappingRules.map((item: { sourceCategoryKey: string; revenueAccount: string }) => [
        item.sourceCategoryKey,
        item.revenueAccount,
      ]),
    ).toEqual([
      ['core_charge', '4200'],
      ['labor', '4000'],
      ['manual_line', '4010'],
    ])
  })

  it('is also in Strg+K while the button is on screen', () => {
    const palette = renderHook(() => useMountedPageActions())
    const form = render(<LegalEntityAccountingProfileForm entity={second} />)
    expect(palette.result.current.flatMap((item) => item.children ?? []).map((item) => item.label)).toEqual([
      buttonName,
    ])
    act(() => form.unmount())
    expect(palette.result.current).toEqual([])
  })

  it('offers nothing to a member who may not edit the profile', () => {
    state.role = 'ACCOUNTING'
    render(<LegalEntityAccountingProfileForm entity={second} />)
    expect(screen.queryByRole('button', { name: buttonName })).not.toBeInTheDocument()
  })

  it.each([
    ['AT', ['13.00', '10.00', '0.00'], 'Konto fehlt für Steuersatz: 13 %, 10 %, 0 %'],
    ['DE', ['19.00', '7.00', '0.00'], 'Konto fehlt für Steuersatz: 19 %, 7 %, 0 %'],
  ])('offers the copy while %s rates other than 20 %% are unmapped', (country, rates, line) => {
    state.profiles.second = profile({
      issuance_unmapped_tax_rates: rates,
      mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
    })
    render(<LegalEntityAccountingProfileForm entity={entity('second', 'Zweite GmbH', country)} />)
    expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /übernehmen/ }).length).toBeGreaterThan(0)
  })

  it('offers nothing once the mappings are complete', () => {
    state.profiles.second = profile({
      issuance_unmapped_tax_rates: [],
      mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
    })
    render(<LegalEntityAccountingProfileForm entity={second} />)
    expect(screen.queryByRole('button', { name: buttonName })).not.toBeInTheDocument()
  })
})
