import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { EstimateOverrunSettings } from './estimate-overrun-settings'

const mockUpdate = vi.fn()
const state = { threshold: '10' }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { estimate_overrun_threshold_pct: state.threshold } }),
  useUpdateFinanceSettings: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))

registerGermanUiForTests()

const open = () => {
  const trigger = screen.getByRole('combobox', { name: 'Rückfrage ab Mehrkosten' })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  return trigger
}

describe('EstimateOverrunSettings (AUT-3871)', () => {
  beforeEach(() => {
    state.threshold = '10'
    mockUpdate.mockReset()
    mockUpdate.mockResolvedValue({})
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
  })
  afterEach(cleanup)

  it('shows the default of 10 % and saves a chosen value from 0 to 10', async () => {
    render(<EstimateOverrunSettings />)
    const trigger = open()
    expect(trigger.textContent).toContain('10 %')
    expect(screen.getAllByRole('option')).toHaveLength(11)

    fireEvent.click(screen.getByRole('option', { name: '5 %' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ estimate_overrun_threshold_pct: 5 }))
  })

  it('keeps a higher value set earlier until somebody changes it', () => {
    state.threshold = '25'
    render(<EstimateOverrunSettings />)
    expect(open().textContent).toContain('25 %')
    expect(screen.getByRole('option', { name: '25 %' })).toBeTruthy()
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})
