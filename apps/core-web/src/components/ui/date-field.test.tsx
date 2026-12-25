import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithPendingEffects } from '@/test/render-with-pending-effects'
import { autoDotDate, DateField, parseDisplayDate, reportInvalidDateField } from './date-field'

registerGermanUiForTests()
afterEach(cleanup)

function Harness({ initial = '2026-10-04' }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <DateField aria-label="Von" value={value} onChange={setValue} />
      <output data-testid="iso">{value}</output>
    </>
  )
}

describe('DateField', () => {
  it('shows an ISO value as TT.MM.JJJJ', () => {
    render(<Harness />)

    expect(screen.getByLabelText('Von')).toHaveValue('04.10.2026')
  })

  it('emits ISO once a real date has been typed and ignores partial or impossible input', () => {
    render(<Harness initial="" />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '12.03.20' } })
    expect(screen.getByTestId('iso')).toHaveTextContent('')

    fireEvent.change(input, { target: { value: '31.02.2026' } })
    expect(screen.getByTestId('iso')).toHaveTextContent('')

    fireEvent.change(input, { target: { value: '12.03.2026' } })
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-03-12')
  })

  it('clears the value when the text is emptied and keeps unfinished text visible on blur', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '04.10.202' } })
    fireEvent.blur(input)
    expect(input).toHaveValue('04.10.202')
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte ein gültiges Datum im Format TT.MM.JJJJ eingeben.')

    fireEvent.change(input, { target: { value: '' } })
    expect(screen.getByTestId('iso')).toHaveTextContent('')
  })

  it('WHEN a date is typed right after the field appears THEN the text is kept', async () => {
    const container = await renderWithPendingEffects(<Harness />)
    const input = within(container).getByLabelText('Von')

    fireEvent.change(input, { target: { value: '31.11.2026' } })

    expect(input).toHaveValue('31.11.2026')
  })

  it('inserts the dots while digits are typed', () => {
    render(<Harness initial="" />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '12032026' } })

    expect(input).toHaveValue('12.03.2026')
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-03-12')
  })

  it('converts a pasted ISO date', () => {
    render(<Harness initial="" />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '2026-05-12' } })

    expect(input).toHaveValue('12.05.2026')
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-05-12')
  })

  it('marks half-typed text as invalid', () => {
    render(<Harness initial="" />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '12.03' } })

    expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  it('follows a value changed from outside', () => {
    const { rerender } = render(<DateField aria-label="Von" value="2026-10-04" onChange={() => undefined} />)

    rerender(<DateField aria-label="Von" value="2026-11-05" onChange={() => undefined} />)

    expect(screen.getByLabelText('Von')).toHaveValue('05.11.2026')
  })

  it('keeps the date when the selected day is picked again and closes the calendar', async () => {
    render(<Harness />)

    fireEvent.click(screen.getByRole('button', { name: 'Kalender öffnen: Von' }))
    fireEvent.click((await screen.findAllByRole('button', { name: /4\. Oktober 2026/ }))[0])

    expect(screen.getByTestId('iso')).toHaveTextContent('2026-10-04')
    expect(screen.getByLabelText('Von')).toHaveValue('04.10.2026')
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  })

  it('re-formats text that replaces the whole value and keeps backspace working', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '1203' } })
    expect(input).toHaveValue('12.03.')

    fireEvent.change(input, { target: { value: '12.03' } })
    expect(input).toHaveValue('12.03')
  })

  it('lets a single digit be corrected in the middle of the date', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '04.1.2026' } })
    expect(input).toHaveValue('04.1.2026')

    fireEvent.change(input, { target: { value: '04.11.2026' } })
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-11-04')
  })

  it('blocks a form submit while the text is not a date, also after blur', () => {
    render(
      <form>
        <DateField aria-label="Von" value="2026-10-04" onChange={() => undefined} />
      </form>,
    )
    const input = screen.getByLabelText('Von') as HTMLInputElement

    expect(input.checkValidity()).toBe(true)
    fireEvent.change(input, { target: { value: '31.02.2026' } })
    fireEvent.blur(input)

    expect(input).toHaveValue('31.02.2026')
    expect(input.checkValidity()).toBe(false)
  })

  it('exposes a German placeholder and a calendar button', () => {
    render(<Harness initial="" />)

    expect(screen.getByLabelText('Von')).toHaveAttribute('placeholder', 'TT.MM.JJJJ')
    expect(screen.getByRole('button', { name: 'Kalender öffnen: Von' })).toBeInTheDocument()
  })

  it('marks dates earlier than minDate as invalid and blocks form submit', () => {
    render(
      <form>
        <DateField aria-label="Von" value="2026-10-31" minDate="2026-10-31" onChange={() => undefined} />
      </form>,
    )
    const input = screen.getByLabelText('Von') as HTMLInputElement

    expect(input.checkValidity()).toBe(true)
    fireEvent.change(input, { target: { value: '30.09.2026' } })

    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.checkValidity()).toBe(false)
  })
})

describe('DateField short input (AUT-3256)', () => {
  const year = new Date().getFullYear()

  /** Types key by key, as the browser reports it, then leaves the field. */
  function typeAndLeave(keys: string) {
    const input = screen.getByLabelText('Von') as HTMLInputElement
    fireEvent.change(input, { target: { value: '' } })
    for (const key of keys) fireEvent.change(input, { target: { value: input.value + key } })
    fireEvent.blur(input)
    return input
  }

  it.each([
    ['01.12.26', '01.12.2026', '2026-12-01'],
    ['1.12.26', '01.12.2026', '2026-12-01'],
    ['011226', '01.12.2026', '2026-12-01'],
    ['01122026', '01.12.2026', '2026-12-01'],
    ['1.2.26', '01.02.2026', '2026-02-01'],
    ['01.1.26', '01.01.2026', '2026-01-01'],
    ['1.12.', `01.12.${year}`, `${year}-12-01`],
  ])('completes typed %s to %s on blur', (keys, shown, iso) => {
    render(<Harness />)

    expect(typeAndLeave(keys)).toHaveValue(shown)
    expect(screen.getByTestId('iso')).toHaveTextContent(iso)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps an impossible date visible with its reason and does not emit it', () => {
    render(<Harness />)

    const input = typeAndLeave('31.11.2026')

    expect(input).toHaveValue('31.11.2026')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Datum gibt es nicht')
    expect(screen.getByRole('alert')).toHaveTextContent('Datum gibt es nicht')
    // Only the cleared start of typing was reported, never a date.
    expect(screen.getByTestId('iso')).toBeEmptyDOMElement()
  })

  it('shows the reason only after the field is left and drops it on the next edit', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '31.11.2026' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.blur(input)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '30.11.2026' } })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByTestId('iso')).toHaveTextContent('2026-11-30')
  })

  it('leaves the reason for a date out of range to the parent', () => {
    render(<DateField aria-label="Von" value="2026-10-31" maxDate="2026-10-31" onChange={() => undefined} />)
    const input = screen.getByLabelText('Von')

    fireEvent.change(input, { target: { value: '01.11.2026' } })
    fireEvent.blur(input)

    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not report a change when an untouched date is only focused and left', () => {
    const onChange = vi.fn()
    render(<DateField aria-label="Von" value="2026-10-04" onChange={onChange} />)

    fireEvent.blur(screen.getByLabelText('Von'))

    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('parseDisplayDate', () => {
  it('only accepts zero-padded real dates', () => {
    expect(parseDisplayDate('29.02.2028')).toBe('2028-02-29')
    expect(parseDisplayDate('29.02.2027')).toBeNull()
    expect(parseDisplayDate('1.2.2026')).toBeNull()
    expect(parseDisplayDate('12.03.0020')).toBeNull()
  })

  it('autoDotDate formats digit runs', () => {
    expect(autoDotDate('1203')).toBe('12.03.')
    expect(autoDotDate('120320')).toBe('12.03.20')
    expect(autoDotDate('12.03.2026x')).toBe('12.03.2026')
  })

  it('marks dates later than maxDate as invalid and blocks form submit', () => {
    render(
      <form>
        <DateField aria-label="Bis" value="2026-12-05" maxDate="2026-12-05" onChange={() => undefined} />
      </form>,
    )
    const input = screen.getByLabelText('Bis') as HTMLInputElement

    expect(input.checkValidity()).toBe(true)
    fireEvent.change(input, { target: { value: '06.12.2026' } })

    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.checkValidity()).toBe(false)
  })
})

describe('reportInvalidDateField (noValidate forms, AUT-2574)', () => {
  function NoValidateForm({ onSend }: { onSend: () => void }) {
    const [value, setValue] = useState('')
    return (
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (reportInvalidDateField(event.currentTarget)) return
          onSend()
        }}
      >
        <DateField aria-label="Eintritt" value={value} onChange={setValue} />
        <button type="submit">Speichern</button>
      </form>
    )
  }

  it('blocks the submit and shows the reason for a date like 99.99.2026', () => {
    let sent = 0
    render(<NoValidateForm onSend={() => (sent += 1)} />)
    const input = screen.getByLabelText('Eintritt') as HTMLInputElement

    fireEvent.change(input, { target: { value: '99.99.2026' } })
    fireEvent.click(screen.getByText('Speichern'))

    expect(sent).toBe(0)
    expect(input.validationMessage).toBe('Datum gibt es nicht')
  })

  it('lets a real date and an empty field through', () => {
    let sent = 0
    render(<NoValidateForm onSend={() => (sent += 1)} />)
    fireEvent.click(screen.getByText('Speichern'))
    fireEvent.change(screen.getByLabelText('Eintritt'), { target: { value: '29.02.2028' } })
    fireEvent.click(screen.getByText('Speichern'))

    expect(sent).toBe(2)
  })
})
