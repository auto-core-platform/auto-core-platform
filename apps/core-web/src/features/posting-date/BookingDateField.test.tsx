import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookingLock } from '@/api/usePostingLock'
import { guardDateSave } from '@/components/ui/date-guard'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BookingDateField } from './BookingDateField'

registerGermanUiForTests()

// December in closing, November locked: what the server answers to accounting and to everyone else.
const ACCOUNTING: BookingLock = { lockDay: '2026-11-30', lockedUntil: '2026-11-30', closingUntil: '2026-12-31' }
const SALES: BookingLock = { ...ACCOUNTING, lockDay: '2026-12-31' }

function renderField(lock: BookingLock | undefined, first: string, minDate?: string) {
  const save = vi.fn()
  function Form() {
    const [day, setDay] = useState(first)
    return (
      <>
        <BookingDateField aria-label="Datum" value={day} onChange={setDay} minDate={minDate} lock={lock} />
        <button type="button" onClick={guardDateSave(() => save(day))}>Buchen</button>
      </>
    )
  }
  render(<Form />)
  const input = screen.getByLabelText('Datum')
  return {
    input,
    save,
    type: (value: string) => fireEvent.change(input, { target: { value } }),
    book: () => fireEvent.click(screen.getByRole('button', { name: 'Buchen' })),
  }
}

/** Days of the open calendar month that can be picked. */
function pickableDays() {
  fireEvent.click(screen.getByRole('button', { name: /Kalender/ }))
  return screen
    .getAllByRole('gridcell')
    .filter((cell) => !cell.hasAttribute('data-outside'))
    .flatMap((cell) => Array.from(cell.querySelectorAll('button')))
    .filter((button) => !button.disabled)
    .map((button) => button.textContent)
}

afterEach(cleanup)

describe('BookingDateField (AUT-4901)', () => {
  it('offers 31.12. to accounting and says that it still counts for December', () => {
    const { save, book } = renderField(ACCOUNTING, '2026-12-31')

    expect(screen.getByTestId('booking-day-note')).toHaveTextContent('Dezember ist im Abschluss, Buchung zählt noch zum Dezember.')
    expect(pickableDays()).toContain('31')
    book()
    expect(save).toHaveBeenCalledWith('2026-12-31')
  })

  it('does not offer 31.12. to sales, says from which day, and holds the save', () => {
    const { save, book, input } = renderField(SALES, '2026-12-31')

    expect(screen.getByRole('alert')).toHaveTextContent('Dezember ist im Abschluss, Buchung ab 01.01.')
    expect(input).toHaveAccessibleDescription('Dezember ist im Abschluss, Buchung ab 01.01.')
    expect(pickableDays()).toEqual([])
    book()
    expect(save).not.toHaveBeenCalled()
  })

  it('lets sales book in January and keeps the reason for the closed days beside the field', () => {
    const { save, book, type } = renderField(SALES, '2026-12-31')

    type('02.01.2027')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('booking-day-note')).toHaveTextContent('Dezember ist im Abschluss, Buchung ab 01.01.')
    book()
    expect(save).toHaveBeenCalledWith('2027-01-02')
  })

  it('names the lock date for everyone in a locked month', () => {
    const { save, book } = renderField({ lockDay: '2026-11-30', lockedUntil: '2026-11-30', closingUntil: null }, '2026-11-15')

    expect(screen.getByRole('alert')).toHaveTextContent('Bis 30.11.2026 gesperrt. Bitte ein späteres Datum wählen.')
    book()
    expect(save).not.toHaveBeenCalled()
  })

  it('says nothing when the closed days lie before the earliest day of the field', () => {
    renderField({ lockDay: '2026-11-30', lockedUntil: '2026-11-30', closingUntil: null }, '2026-12-20', '2026-12-15')

    expect(screen.queryByTestId('booking-day-note')).toBeNull()
  })

  it('offers every day while the lock is not known, so the server decides', () => {
    const { save, book } = renderField(undefined, '2026-12-31')

    expect(screen.queryByTestId('booking-day-note')).toBeNull()
    book()
    expect(save).toHaveBeenCalledWith('2026-12-31')
  })

  it('is English in the English UI', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('finance')
    try {
      renderField(SALES, '2027-01-02')
      expect(screen.getByTestId('booking-day-note')).toHaveTextContent('December is being closed, book from 01/01')
    } finally {
      await changeUiLanguage('de')
    }
  })
})
