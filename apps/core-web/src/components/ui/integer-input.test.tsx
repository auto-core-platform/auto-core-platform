import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { IntegerInput } from './integer-input'

function Harness() {
  const [value, setValue] = useState(7)
  return (
    <>
      <IntegerInput aria-label="Nummer" value={value} onValueChange={setValue} />
      <button type="button" onClick={() => setValue(42)}>load</button>
      <output>{String(value)}</output>
    </>
  )
}

describe('IntegerInput', () => {
  afterEach(cleanup)

  it('reads "1.200" as 1200 and shows the plain number on blur', () => {
    render(<Harness />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '1.200' } })
    expect(screen.getByRole('status')).toHaveTextContent('1200')
    fireEvent.blur(input)
    expect(input).toHaveValue('1200')
  })

  it('keeps unreadable text and reports NaN', () => {
    render(<Harness />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '1,5' } })
    fireEvent.blur(input)
    expect(input).toHaveValue('1,5')
    expect(screen.getByRole('status')).toHaveTextContent('NaN')
  })

  it('takes over a value set from outside', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'load' }))
    expect(screen.getByRole('textbox')).toHaveValue('42')
  })
})
