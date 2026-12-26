import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import { CustomerAdvanceDaysSetting, WriteOffLimitSettings } from './write-off-limit-settings'

const mockUpdate = vi.fn()

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({
    data: { write_off_small_amount_limit: '5', write_off_skonto_percent_limit: '3', customer_advance_due_days: 30 },
  }),
  useUpdateFinanceSettings: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))

registerGermanUiForTests()

const labels = deSettings.finance.writeOffLimits

describe('WriteOffLimitSettings (AUT-2915)', () => {
  afterEach(cleanup)

  it('shows the defaults and saves a new limit', async () => {
    mockUpdate.mockResolvedValue({})
    render(<WriteOffLimitSettings />)
    const small = screen.getByRole('combobox', { name: labels.smallAmount })
    expect(small.textContent).toContain('5,00')
    expect(screen.getByRole('combobox', { name: labels.skontoPercent }).textContent).toContain('3 %')

    fireEvent.keyDown(small, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: /10,00/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ write_off_small_amount_limit: 10 }))
  })
})

describe('CustomerAdvanceDaysSetting (AUT-2925)', () => {
  afterEach(cleanup)

  it('shows 30 days and saves another limit', async () => {
    mockUpdate.mockResolvedValue({})
    render(<CustomerAdvanceDaysSetting />)
    const days = screen.getByRole('combobox', { name: deSettings.finance.customerAdvanceDays.label })
    expect(days.textContent).toContain('30')

    fireEvent.keyDown(days, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: '60' }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ customer_advance_due_days: 60 }))
  })
})
