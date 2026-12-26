import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import { SplitInvoicingSettings } from './split-invoicing-settings'

const mockUpdate = vi.fn()
const state = {
  enabled: false,
  role: 'OWNER',
  payers: [] as Array<Record<string, unknown>>,
  companies: [] as Array<{ id: string; name: string }>,
}

vi.mock('@/api/site-admin', () => ({ useLegalEntities: () => ({ data: state.companies }) }))
vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { split_invoicing_enabled: state.enabled } }),
  useUpdateFinanceSettings: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: state.role } }),
}))
vi.mock('@/api/useCostBearerPayers', () => ({
  useCostBearerPayers: () => ({ data: state.payers, isLoading: false }),
  useUpsertCostBearerPayer: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteCostBearerPayer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/brands', () => ({
  useBrands: (filters?: { includeInactive?: boolean }) => ({
    data: filters?.includeInactive ? [{ id: 17, name: 'Skoda', isActive: false }] : [],
  }),
}))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => <div data-testid="brand-combobox" /> }))
vi.mock('@/components/customers/BillToCustomerPicker', () => ({
  BillToCustomerPicker: () => <div data-testid="payer-picker" />,
}))

registerGermanUiForTests()

const toggleLabel = deSettings.finance.splitInvoicing.toggle

describe('SplitInvoicingSettings (AUT-640)', () => {
  beforeEach(() => {
    state.enabled = false
    state.role = 'OWNER'
    state.payers = []
    state.companies = []
    mockUpdate.mockReset()
    mockUpdate.mockResolvedValue({})
  })
  afterEach(cleanup)

  it('lets the owner switch the flag on and hides the payer panel while it is off', async () => {
    render(<SplitInvoicingSettings />)
    expect(screen.queryByTestId('cost-bearer-payers-panel')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: toggleLabel }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ split_invoicing_enabled: true }))
  })

  it('disables the toggle for everyone but the owner', () => {
    state.role = 'ADMIN'
    render(<SplitInvoicingSettings />)
    expect(screen.getByRole('checkbox', { name: toggleLabel })).toBeDisabled()
    expect(screen.getByText(deSettings.finance.splitInvoicing.ownerOnly)).toBeTruthy()
  })

  it('shows the empty payer state when the flag is on and no payer is set', () => {
    state.enabled = true
    render(<SplitInvoicingSettings />)
    expect(screen.getByTestId('cost-bearer-payers-panel').textContent).toContain(
      deSettings.finance.splitInvoicing.payers.empty,
    )
    expect(screen.queryByTestId('cost-bearer-payer-list')).toBeNull()
  })

  it('lists a configured payer by name', () => {
    state.enabled = true
    state.payers = [
      { id: 'p1', cost_bearer: 'WARRANTY', brand_id: null, payer_customer_id: 'c1', payer_name: 'Importer GmbH' },
    ]
    render(<SplitInvoicingSettings />)
    expect(screen.getByTestId('cost-bearer-payer-list').textContent).toContain('Importer GmbH')
  })

  it('WHEN a payer rule belongs to a deactivated brand THEN the brand name is shown, not its id', () => {
    state.enabled = true
    state.payers = [
      { id: 'p2', cost_bearer: 'WARRANTY', brand_id: 17, payer_customer_id: 'c1', payer_name: 'Importer GmbH' },
    ]
    render(<SplitInvoicingSettings />)
    const list = screen.getByTestId('cost-bearer-payer-list').textContent ?? ''
    expect(list).toContain('Skoda')
    expect(list).not.toContain('17')
  })

  it('WHEN there are several companies THEN a payer can be set per company and the list names it (AUT-4587)', () => {
    state.enabled = true
    state.companies = [
      { id: 'le-1', name: 'Autohaus Nord' },
      { id: 'le-2', name: 'Autohaus Sued' },
    ]
    state.payers = [
      {
        id: 'p3',
        cost_bearer: 'WARRANTY',
        brand_id: null,
        legal_entity_id: 'le-2',
        payer_customer_id: 'c1',
        payer_name: 'Importer GmbH',
      },
    ]
    render(<SplitInvoicingSettings />)
    expect(screen.getByLabelText(deSettings.finance.splitInvoicing.payers.company)).toBeTruthy()
    expect(screen.getByTestId('cost-bearer-payer-list').textContent).toContain('Autohaus Sued')
  })

  it('WHEN there is one company THEN no company select is shown (AUT-4587)', () => {
    state.enabled = true
    state.companies = [{ id: 'le-1', name: 'Autohaus Nord' }]
    render(<SplitInvoicingSettings />)
    expect(screen.queryByLabelText(deSettings.finance.splitInvoicing.payers.company)).toBeNull()
  })
})
