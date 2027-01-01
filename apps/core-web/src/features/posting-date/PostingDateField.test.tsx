import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { BookingLock } from '@/api/usePostingLock'
import { PostingDateField } from './PostingDateField'
import { keptPostingChoice } from './posting-date'

registerGermanUiForTests()

const lockedUntil = (day: string | null): BookingLock => ({ lockDay: day, lockedUntil: day, closingUntil: null })

function renderField(documentDate: string, lock: BookingLock) {
  const onChange = vi.fn()
  function Field() {
    const [choice, setChoice] = useState<string | null>(null)
    return (
      <PostingDateField
        documentDate={documentDate}
        choice={choice}
        lock={lock}
        onChange={(next) => {
          onChange(next)
          setChoice(next)
        }}
      />
    )
  }
  render(<Field />)
  const input = screen.getByLabelText('Buchungsdatum')
  return { input, onChange, type: (value: string) => fireEvent.change(input, { target: { value } }) }
}

describe('PostingDateField (AUT-4613)', () => {
  it('shows the bill date and no note in an open month', () => {
    const { input } = renderField('2026-01-28', lockedUntil('2025-12-31'))

    expect(input).toHaveValue('28.01.2026')
    expect(screen.queryByTestId('posting-date-note')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers the first open day and names the closed month', () => {
    const { input } = renderField('2026-01-28', lockedUntil('2026-01-31'))

    expect(input).toHaveValue('01.02.2026')
    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('Jänner ist abgeschlossen, Buchung am 01.02.')
  })

  it('names the lock day when only a part of the month is locked', () => {
    renderField('2026-01-10', lockedUntil('2026-01-15'))

    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('15.01.')
    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('16.01.')
  })

  it('keeps another open day the user types', () => {
    const { onChange, type } = renderField('2026-01-28', lockedUntil('2026-01-31'))

    type('10.02.2026')

    expect(onChange).toHaveBeenLastCalledWith('2026-02-10')
    expect(screen.queryByTestId('posting-date-note')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('goes back to the default when the field is emptied', () => {
    const { onChange, type } = renderField('2026-01-28', lockedUntil(null))

    type('10.02.2026')
    type('')

    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('offers sales the first day after the month in closing and names the month', () => {
    const { input, type } = renderField('2026-12-28', { lockDay: '2026-12-31', lockedUntil: '2026-11-30', closingUntil: '2026-12-31' })

    expect(input).toHaveValue('01.01.2027')
    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('Dezember ist im Abschluss, Buchung am 01.01.')

    type('30.12.2026')
    expect(screen.getByRole('alert')).toHaveTextContent('Dezember ist im Abschluss, Buchung ab 01.01.')
  })

  it('keeps the bill date for accounting and says that it counts for the month in closing', () => {
    const { input, type } = renderField('2026-12-28', { lockDay: '2026-11-30', lockedUntil: '2026-11-30', closingUntil: '2026-12-31' })

    expect(input).toHaveValue('28.12.2026')
    expect(screen.getByTestId('booking-day-note')).toHaveTextContent('Dezember ist im Abschluss, Buchung zählt noch zum Dezember.')
    expect(screen.queryByRole('alert')).toBeNull()

    type('02.01.2027')
    expect(screen.queryByTestId('booking-day-note')).toBeNull()
  })

  it('names the lock, not the closing, for a bill of a locked month while the next month is in closing', () => {
    renderField('2026-11-10', { lockDay: '2026-12-31', lockedUntil: '2026-11-30', closingUntil: '2026-12-31' })

    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('November ist abgeschlossen, Buchung am 01.01.')
  })

  it('drops a chosen day the new bill date has passed', () => {
    expect(keptPostingChoice('2026-02-10', '2026-02-20')).toBeNull()
    expect(keptPostingChoice('2026-02-10', '2026-02-01')).toBe('2026-02-10')
  })
})
