import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import { DefaultRevenueGroupsSettings } from './default-revenue-groups-settings'

const mockUpdate = vi.fn()
const state = { labor: 1 as number | null, loadFailed: false }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({
    data: {
      default_revenue_group_labor_id: state.labor,
      default_revenue_group_fee_id: null,
      default_revenue_group_vehicle_margin_id: null,
      default_revenue_group_manual_id: null,
      default_revenue_group_vehicle_standard_id: null,
      default_revenue_group_accessory_id: null,
      default_revenue_group_transfer_id: null,
    },
  }),
  useRevenueGroups: () => ({
    isLoading: false,
    isError: state.loadFailed,
    data: [
      { id: 1, name: 'Arbeit 20%', tax_rate: 20, is_active: true },
      { id: 2, name: 'Teile 20%', tax_rate: 20, is_active: true },
      { id: 3, name: 'Alt', tax_rate: 20, is_active: false },
    ],
  }),
  useUpdateFinanceSettings: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))

registerGermanUiForTests()

const copy = deSettings.finance.defaultRevenueGroups

describe('DefaultRevenueGroupsSettings (AUT-2595)', () => {
  beforeEach(() => {
    state.labor = 1
    state.loadFailed = false
    mockUpdate.mockReset()
    mockUpdate.mockResolvedValue({})
  })
  afterEach(cleanup)

  it('shows the seven sources with the chosen group', () => {
    render(<DefaultRevenueGroupsSettings />)
    for (const label of Object.values(copy.sources)) {
      expect(screen.getByRole('combobox', { name: label })).toBeTruthy()
    }
    expect(screen.getByRole('combobox', { name: copy.sources.labor }).textContent).toContain('Arbeit 20%')
  })

  it('saves a chosen group', async () => {
    render(<DefaultRevenueGroupsSettings />)
    fireEvent.click(screen.getByRole('combobox', { name: copy.sources.fee }))
    fireEvent.click(await screen.findByRole('option', { name: 'Teile 20% (20 %)' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ default_revenue_group_fee_id: 2 }))
  })

  it('clears a default with "Keine Gruppe"', async () => {
    render(<DefaultRevenueGroupsSettings />)
    fireEvent.click(screen.getByRole('combobox', { name: copy.sources.labor }))
    fireEvent.click(await screen.findByRole('option', { name: copy.none }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ default_revenue_group_labor_id: null }))
  })

  it('does not offer inactive groups', async () => {
    render(<DefaultRevenueGroupsSettings />)
    fireEvent.click(screen.getByRole('combobox', { name: copy.sources.fee }))
    await screen.findByRole('option', { name: copy.none })
    expect(screen.queryByRole('option', { name: /Alt/ })).toBeNull()
  })

  it('reports a load failure', () => {
    state.loadFailed = true
    render(<DefaultRevenueGroupsSettings />)
    expect(screen.getByRole('status').textContent).toBe(copy.loadFailed)
  })
})
