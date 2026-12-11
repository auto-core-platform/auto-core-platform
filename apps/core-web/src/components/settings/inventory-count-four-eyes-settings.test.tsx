import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import { InventoryCountFourEyesSettings } from './inventory-count-four-eyes-settings'

const mockUpdate = vi.fn()
const state = { enabled: false, role: 'OWNER' }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { inventory_count_four_eyes: state.enabled } }),
  useUpdateFinanceSettings: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: state.role } }),
}))

registerGermanUiForTests()

const toggleLabel = deSettings.finance.inventoryFourEyes.toggle

describe('InventoryCountFourEyesSettings (AUT-2122)', () => {
  beforeEach(() => {
    state.enabled = false
    state.role = 'OWNER'
    mockUpdate.mockReset()
    mockUpdate.mockResolvedValue({})
  })
  afterEach(cleanup)

  it('lets the owner switch the rule on', async () => {
    render(<InventoryCountFourEyesSettings />)
    fireEvent.click(screen.getByRole('checkbox', { name: toggleLabel }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ inventory_count_four_eyes: true }))
  })

  it('switches the rule off again', async () => {
    state.enabled = true
    render(<InventoryCountFourEyesSettings />)
    fireEvent.click(screen.getByRole('checkbox', { name: toggleLabel }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ inventory_count_four_eyes: false }))
  })

  it('disables the toggle for everyone but the owner', () => {
    state.role = 'ADMIN'
    render(<InventoryCountFourEyesSettings />)
    expect(screen.getByRole('checkbox', { name: toggleLabel })).toBeDisabled()
    expect(screen.getByText(deSettings.finance.inventoryFourEyes.ownerOnly)).toBeTruthy()
  })
})
