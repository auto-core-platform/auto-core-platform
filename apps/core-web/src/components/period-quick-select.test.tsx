import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PeriodQuickSelect } from './period-quick-select'

registerGermanUiForTests()

describe('PeriodQuickSelect', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 8, 10, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('sets first and last day of the current month on click and marks it pressed', () => {
    const onChange = vi.fn()
    render(<PeriodQuickSelect period={{ dateFrom: '2026-11-01', dateTo: '2026-11-30' }} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Vormonat' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Aktueller Monat' }))
    expect(onChange).toHaveBeenCalledWith({ dateFrom: '2026-12-01', dateTo: '2026-12-31' })
  })

  it('uses the fiscal year start month for the fiscal year pick', () => {
    const onChange = vi.fn()
    render(<PeriodQuickSelect period={{ dateFrom: '', dateTo: '' }} fiscalYearStartMonth={4} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Geschäftsjahr bis heute' }))
    expect(onChange).toHaveBeenCalledWith({ dateFrom: '2026-04-01', dateTo: '2026-12-08' })
  })

  it('shifts one month with the arrows and shows custom for a free range', () => {
    const onChange = vi.fn()
    render(<PeriodQuickSelect period={{ dateFrom: '2026-03-05', dateTo: '2026-03-20' }} onChange={onChange} />)
    expect(screen.getByText('Benutzerdefiniert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Einen Monat zurück' }))
    expect(onChange).toHaveBeenCalledWith({ dateFrom: '2026-02-01', dateTo: '2026-02-28' })
  })

  it('disables the arrows while the period is empty', () => {
    render(<PeriodQuickSelect period={{ dateFrom: '', dateTo: '' }} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Einen Monat vor' })).toBeDisabled()
  })
})
