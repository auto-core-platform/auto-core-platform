import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LegalEntityRecord, UpdateLegalEntityPayload } from '@/api/site-admin'
import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { LegalEntitiesSettingsTab } from './LegalEntitiesSettingsTab'

const server = vi.hoisted(() => ({
  entity: {} as Record<string, unknown>,
  bodies: [] as Record<string, unknown>[],
}))

vi.mock('@/api/site-admin', async (importOriginal) => {
  const idle = { mutateAsync: vi.fn(), isPending: false }
  return {
    ...(await importOriginal<typeof import('@/api/site-admin')>()),
    useLegalEntities: () => ({ data: [server.entity] as unknown as LegalEntityRecord[], isLoading: false }),
    useCreateLegalEntity: () => idle,
    useUpdateLegalEntity: () => ({
      mutateAsync: async ({ id, ...body }: UpdateLegalEntityPayload) => {
        server.bodies.push(body)
        return { ...server.entity, id }
      },
      isPending: false,
    }),
    useAccountingProfile: () => ({ data: undefined, isLoading: true }),
    useAccountingProfiles: () => [],
    useUpdateAccountingProfile: () => idle,
  }
})
vi.mock('@/components/settings/document-branding/DocumentBrandingSettings', () => ({
  DocumentBrandingSettings: () => null,
}))
vi.mock('@/components/settings/document-branding/OutdatedFooterNotice', () => ({ OutdatedFooterNotice: () => null }))
vi.mock('@/components/settings/legal-entity-bank-accounts', () => ({ LegalEntityBankAccounts: () => null }))
vi.mock('@/components/settings/ShopSuppliesCard', () => ({ ShopSuppliesCard: () => null }))

registerGermanUiForTests()

const seller = deSettings.legalEntities.seller

function open(country: 'AT' | 'DE') {
  server.entity = {
    id: 'le-1',
    tenant_id: 't1',
    name: 'Erste GmbH',
    country_iso: country,
    is_active: true,
    rksv_mode: 'OFF',
    payment_terms_days: 14,
    seller_readiness: { is_ready: false, missing_fields: [] },
  }
  render(
    <MemoryRouter initialEntries={['/settings/legal-entities/le-1/invoice-data']}>
      <Routes>
        <Route path="/settings/legal-entities/:entityId/:entitySection" element={<LegalEntitiesSettingsTab />} />
      </Routes>
    </MemoryRouter>,
  )
}

const openSelect = (label: string | RegExp) =>
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter' })
const choose = async (label: string | RegExp, option: string) => {
  openSelect(label)
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
  // Lets the autosave debounce pass.
  await act(() => vi.advanceTimersByTimeAsync(1000))
}
const taxation = new RegExp(`^${seller.taxation.label}`)

describe('Legal entity fiscal mode ACP with TSE (AUT-4488)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    server.bodies.length = 0
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('saves the mode for a German company once it says it is taxed on agreed amounts', async () => {
    open('DE')
    await choose(seller.fields.rksvModeDe, seller.rksv.acpTse)

    expect(screen.getByRole('alert').textContent).toBe(seller.taxation.required)
    expect(server.bodies).toEqual([])

    await choose(taxation, seller.taxation.agreed)

    expect(server.bodies).toEqual([{ rksvMode: 'REQUIRED_ACP_TSE', vatTaxation: 'AGREED' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not save the mode for a company taxed on received amounts', async () => {
    open('DE')
    await choose(seller.fields.rksvModeDe, seller.rksv.acpTse)
    await choose(taxation, seller.taxation.received)

    expect(screen.getByRole('alert').textContent).toBe(seller.taxation.refused)
    expect(server.bodies).toEqual([])
  })

  it('does not offer ACP with TSE to an Austrian company', () => {
    open('AT')
    openSelect(seller.fields.rksvMode)

    expect(screen.queryByRole('option', { name: seller.rksv.acpTse })).toBeNull()
    expect(screen.getByRole('option', { name: seller.rksv.acpRksv }).getAttribute('aria-disabled')).toBe('true')
  })
})

describe('Legal entity register fields by country (AUT-3417)', () => {
  afterEach(cleanup)
  const { fields } = seller

  it('names them Handelsregister for a German company and shows no RKSV', () => {
    open('DE')

    expect(screen.getByLabelText(fields.registrationNumberDe).getAttribute('placeholder')).toBe(
      fields.registrationNumberDePlaceholder,
    )
    expect(screen.getByLabelText(fields.registrationCourtDe)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: fields.rksvModeDe })).toBeTruthy()
    expect(screen.queryByText(/Firmenbuch|\(RKSV\)/)).toBeNull()
  })

  it('names them Firmenbuch for an Austrian company and keeps the RKSV row', () => {
    open('AT')

    expect(screen.getByLabelText(fields.registrationNumber)).toBeTruthy()
    expect(screen.getByLabelText(fields.registrationCourt)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: fields.rksvMode })).toBeTruthy()
    expect(screen.queryByText(fields.registrationNumberDe)).toBeNull()
  })
})
