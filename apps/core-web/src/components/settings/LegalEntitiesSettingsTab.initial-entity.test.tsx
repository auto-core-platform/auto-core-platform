import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { LegalEntityRecord } from '@/api/site-admin'
import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { LegalEntitiesSettingsTab } from './LegalEntitiesSettingsTab'

const entity = (id: string, name: string) =>
  ({
    id,
    tenant_id: 't1',
    name,
    country_iso: 'AT',
    is_active: true,
    payment_terms_days: 14,
    seller_readiness: { is_ready: false, missing_fields: [] },
  }) as unknown as LegalEntityRecord

const created = entity('le-3', 'Dritte GmbH')
const createAsync = vi.hoisted(() => vi.fn())
const updateAsync = vi.hoisted(() => vi.fn())
const entities = [entity('le-1', 'Erste GmbH'), entity('le-2', 'Zweite GmbH')]

vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  const idle = { mutateAsync: vi.fn(), isPending: false }
  return {
    ...actual,
    useLegalEntities: () => ({ data: entities, isLoading: false }),
    useCreateLegalEntity: () => ({ mutateAsync: createAsync, isPending: false }),
    useUpdateLegalEntity: () => ({ mutateAsync: updateAsync, isPending: false }),
    useAccountingProfile: () => ({ data: undefined, isLoading: true }),
    useUpdateAccountingProfile: () => idle,
  }
})
vi.mock('@/components/settings/document-branding/DocumentBrandingSettings', () => ({
  DocumentBrandingSettings: () => null,
}))
vi.mock('@/components/settings/legal-entity-bank-accounts', () => ({ LegalEntityBankAccounts: () => null }))
vi.mock('@/components/settings/ShopSuppliesCard', () => ({ ShopSuppliesCard: () => null }))

registerGermanUiForTests()

function renderTab(initialEntityId?: string, path = '/settings/legal-entities') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings/legal-entities" element={<LegalEntitiesSettingsTab initialEntityId={initialEntityId} />} />
        <Route
          path="/settings/legal-entities/:entityId/:entitySection"
          element={<LegalEntitiesSettingsTab initialEntityId={initialEntityId} />}
        />
      </Routes>
    </MemoryRouter>,
  )
}
afterEach(cleanup)

function selectedRowName() {
  return screen
    .getAllByRole('row')
    .find((row) => row.getAttribute('data-state') === 'selected')
    ?.textContent
}

describe('LegalEntitiesSettingsTab initialEntityId (AUT-1660)', () => {
  it('selects the entity from the link, not the first one', () => {
    renderTab('le-2')
    expect(selectedRowName()).toContain('Zweite GmbH')
  })

  it('falls back to the first entity when the id is unknown', () => {
    renderTab('deleted')
    expect(selectedRowName()).toContain('Erste GmbH')
  })

  it('keeps the entity and section of the URL', () => {
    renderTab(undefined, '/settings/legal-entities/le-2/branding')
    expect(selectedRowName()).toContain('Zweite GmbH')
  })

  it('keeps a newly created entity selected while the list still holds the old data', async () => {
    createAsync.mockResolvedValue(created)
    renderTab()
    expect(selectedRowName()).toContain('Erste GmbH')

    fireEvent.change(screen.getByLabelText(deSettings.legalEntities.create.nameLabel), { target: { value: 'Dritte GmbH' } })
    fireEvent.submit(screen.getByLabelText(deSettings.legalEntities.create.nameLabel).closest('form') as HTMLFormElement)

    await waitFor(() => expect(createAsync).toHaveBeenCalled())
    // The list is still stale (no row for the new entity), so the old selection must not come back.
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(selectedRowName()).toBeUndefined())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(selectedRowName()).toBeUndefined()
  })
})

describe('LegalEntitiesSettingsTab entity switch (AUT-3322)', () => {
  it('sends nothing to the next entity after a save for the previous one failed', async () => {
    updateAsync.mockRejectedValue(new Error('offline'))
    const { unmount } = renderTab('le-1')
    fireEvent.change(screen.getByDisplayValue('Erste GmbH'), { target: { value: 'Erste neu GmbH' } })
    await waitFor(() => expect(updateAsync).toHaveBeenCalledTimes(1), { timeout: 3000 })

    fireEvent.click(screen.getAllByText('Zweite GmbH')[0])
    await waitFor(() => expect(screen.getByDisplayValue('Zweite GmbH')).toBeInTheDocument())
    unmount()

    expect(updateAsync.mock.calls.map(([payload]) => payload.id)).toEqual(['le-1'])
  })
})
