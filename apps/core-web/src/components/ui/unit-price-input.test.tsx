import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { UnitPriceInput } from './unit-price-input'

function Field() {
  const [text, setText] = useState('')
  return <UnitPriceInput id="price" aria-label="price" value={text} onValueChange={setText} />
}

describe('UnitPriceInput (AUT-3264)', () => {
  it('keeps "0,034" as typed, without rounding it on leaving the field', () => {
    render(<Field />)
    const field = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(field, { target: { value: '0,034' } })
    fireEvent.blur(field)
    expect(field).toHaveValue('0,034')
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it('marks more than 4 decimals while typing', () => {
    render(<Field />)
    const field = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(field, { target: { value: '0,03456' } })
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('Höchstens 4 Nachkommastellen')
  })
})
