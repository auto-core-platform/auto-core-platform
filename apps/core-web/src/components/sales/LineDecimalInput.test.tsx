import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LineDecimalInput } from './LineDecimalInput'
import { deSales } from '@/test/de-sales'

function Harness({ initial, optional, onValue }: { initial: number | ''; optional?: boolean; onValue: (value: number | '') => void }) {
  const [value, setValue] = useState<number | ''>(initial)
  return (
    <>
      <LineDecimalInput
        id="price"
        kind="price"
        aria-label="price"
        optional={optional}
        value={value}
        onValueChange={(next) => {
          setValue(next)
          onValue(next)
        }}
      />
      <button type="button" onClick={() => setValue(7)}>load</button>
    </>
  )
}

describe('LineDecimalInput', () => {
  afterEach(cleanup)

  it('keeps the typed text while typing and formats it on blur', () => {
    const onValue = vi.fn()
    render(<Harness initial={10} onValue={onValue} />)
    const input = screen.getByRole('textbox')
    expect(input).toHaveValue('10,00')
    fireEvent.change(input, { target: { value: '1.200' } })
    expect(input).toHaveValue('1.200')
    expect(onValue).toHaveBeenLastCalledWith(1200)
    fireEvent.blur(input)
    expect(input).toHaveValue('1.200,00')
  })

  it('reports unreadable text at the field, keeps it on blur and hands on NaN', () => {
    const onValue = vi.fn()
    render(<Harness initial={10} onValue={onValue} />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '1e3' } })
    fireEvent.blur(input)
    expect(input).toHaveValue('1e3')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.lineNumber.format)
    expect(onValue).toHaveBeenLastCalledWith(Number.NaN)
    fireEvent.click(screen.getByRole('button', { name: 'load' }))
    expect(input).toHaveValue('7,00')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('treats an empty optional field as no value and selects the old value on focus', () => {
    const onValue = vi.fn()
    render(<Harness initial={5} optional onValue={onValue} />)
    const input = screen.getByRole<HTMLInputElement>('textbox')
    fireEvent.focus(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
    expect(fireEvent.mouseUp(input)).toBe(false)
    expect(fireEvent.mouseUp(input)).toBe(true)
    fireEvent.change(input, { target: { value: '' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onValue).toHaveBeenLastCalledWith('')
  })
})
