import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PostingDateField } from './PostingDateField'
import { keptPostingChoice } from './posting-date'

registerGermanUiForTests()

function renderField(documentDate: string, lockDay: string | null) {
  const onChange = vi.fn()
  function Field() {
    const [choice, setChoice] = useState<string | null>(null)
    return (
      <PostingDateField
        documentDate={documentDate}
        choice={choice}
        lockDay={lockDay}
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
    const { input } = renderField('2026-01-28', '2025-12-31')

    expect(input).toHaveValue('28.01.2026')
    expect(screen.queryByTestId('posting-date-note')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers the first open day and names the closed month', () => {
    const { input } = renderField('2026-01-28', '2026-01-31')

    expect(input).toHaveValue('01.02.2026')
    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('Jänner ist abgeschlossen, Buchung am 01.02.')
  })

  it('names the lock day when only a part of the month is locked', () => {
    renderField('2026-01-10', '2026-01-15')

    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('15.01.')
    expect(screen.getByTestId('posting-date-note')).toHaveTextContent('16.01.')
  })

  it('keeps another open day the user types', () => {
    const { onChange, type } = renderField('2026-01-28', '2026-01-31')

    type('10.02.2026')

    expect(onChange).toHaveBeenLastCalledWith('2026-02-10')
    expect(screen.queryByTestId('posting-date-note')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('goes back to the default when the field is emptied', () => {
    const { onChange, type } = renderField('2026-01-28', null)

    type('10.02.2026')
    type('')

    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('drops a chosen day the new bill date has passed', () => {
    expect(keptPostingChoice('2026-02-10', '2026-02-20')).toBeNull()
    expect(keptPostingChoice('2026-02-10', '2026-02-01')).toBe('2026-02-10')
  })
})
