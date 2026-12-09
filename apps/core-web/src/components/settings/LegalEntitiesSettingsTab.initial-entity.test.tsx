import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LegalEntityRecord } from '@/api/site-admin'
import { registerGermanUiForTests } from '@/test/german-ui'

import { LegalEntitiesSettingsTab } from './LegalEntitiesSettingsTab'

const entity = (id: string, name: string) =>
  ({
    id,
    tenant_id: 't1',
    name,
    country_iso: 'AT',
    is_active: true,
    seller_readiness: { is_ready: false, missing_fields: [] },
  }) as unknown as LegalEntityRecord

const entities = [entity('le-1', 'Erste GmbH'), entity('le-2', 'Zweite GmbH')]

vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  const idle = { mutateAsync: vi.fn(), isPending: false }
  return {
    ...actual,
    useLegalEntities: () => ({ data: entities, isLoading: false }),
    useCreateLegalEntity: () => idle,
    useUpdateLegalEntity: () => idle,
    useAccountingProfile: () => ({ data: undefined, isLoading: true }),
    useUpdateAccountingProfile: () => idle,
  }
})
vi.mock('@/components/settings/document-branding/DocumentBrandingSettings', () => ({
  DocumentBrandingSettings: () => null,
}))
vi.mock('@/components/settings/ShopSuppliesCard', () => ({ ShopSuppliesCard: () => null }))

registerGermanUiForTests()
afterEach(cleanup)

function selectedRowName() {
  return screen
    .getAllByRole('row')
    .find((row) => row.getAttribute('data-state') === 'selected')
    ?.textContent
}

describe('LegalEntitiesSettingsTab initialEntityId (AUT-1660)', () => {
  it('selects the entity from the link, not the first one', () => {
    render(<LegalEntitiesSettingsTab initialEntityId="le-2" />)
    expect(selectedRowName()).toContain('Zweite GmbH')
  })

  it('falls back to the first entity when the id is unknown', () => {
    render(<LegalEntitiesSettingsTab initialEntityId="deleted" />)
    expect(selectedRowName()).toContain('Erste GmbH')
  })
})
