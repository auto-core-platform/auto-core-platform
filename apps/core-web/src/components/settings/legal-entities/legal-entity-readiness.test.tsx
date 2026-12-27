import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LegalEntityRecord } from '@/api/site-admin'
import deSettings from '../../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LegalEntitiesList } from './legal-entities-list'

const table = deSettings.legalEntities.table
const state = vi.hoisted(() => ({
  profiles: {} as Record<string, { data?: unknown; isError?: boolean }>,
}))

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useAccountingProfiles: (ids: string[]) => ids.map((id) => state.profiles[id] ?? {}),
}))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))

registerGermanUiForTests()
afterEach(() => cleanup())

const profile = (...unmapped: string[]) => ({ data: { issuance_unmapped_tax_rates: unmapped } })

function renderList(missingSeller: string[] = [], country = 'AT') {
  const entity = {
    id: 'le-2',
    name: 'Zweite GmbH',
    country_iso: country,
    is_active: true,
    seller_readiness: { is_ready: missingSeller.length === 0, missing_fields: missingSeller },
  } as unknown as LegalEntityRecord
  render(
    <MemoryRouter>
      <LegalEntitiesList
        entities={[entity]}
        selectedEntityId={null}
        isUpdating={false}
        onSelect={vi.fn()}
        onToggleActive={vi.fn()}
      />
    </MemoryRouter>,
  )
}

const ready = () => screen.queryByText(table.readyBadge, { exact: true })

describe('legal entity readiness column (AUT-3399)', () => {
  it('shows Bereit when invoice data and accounting mappings are complete', () => {
    state.profiles = { 'le-2': profile() }
    renderList()
    expect(ready()).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each([
    ['AT', ['13.00', '10.00', '0.00']],
    ['DE', ['19.00', '7.00', '0.00']],
  ])('says Buchhaltung fehlt for a %s company with only 20 %% mapped and links to the profile', (country, rates) => {
    state.profiles = { 'le-2': profile(...rates) }
    renderList([], country)
    expect(ready()).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: table.accountingMissing })).toHaveAttribute(
      'href',
      '/settings/finance?subtab=accounting-export&legalEntityId=le-2',
    )
  })

  it('names both missing parts, each with its own link', () => {
    state.profiles = { 'le-2': profile('20.00') }
    renderList(['vat_id'])
    expect(screen.getByRole('link', { name: table.invoiceDataMissing })).toHaveAttribute(
      'href',
      '/settings/legal-entities/le-2/invoice-data',
    )
    expect(screen.getByRole('link', { name: table.accountingMissing })).toBeInTheDocument()
  })

  it.each([
    [{}, table.accountingChecking],
    [{ isError: true }, table.accountingUnknown],
  ])('never claims Bereit without a loaded profile (%o)', (query, text) => {
    state.profiles = { 'le-2': query }
    renderList()
    expect(ready()).not.toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})
