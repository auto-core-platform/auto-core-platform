import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { readInteger } from '@/lib/euro-input'

import { IntegerInput } from './integer-input'

function Harness({ initial = '7' }: { initial?: string }) {
  const [text, setText] = useState(initial)
  return (
    <>
      <IntegerInput aria-label="Nummer" value={text} onValueChange={setText} />
      <output>{String(readInteger(text))}</output>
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

  it('mounts with unreadable text and keeps it', () => {
    render(<Harness initial="1,5" />)
    const input = screen.getByRole('textbox')
    fireEvent.blur(input)
    expect(input).toHaveValue('1,5')
    expect(screen.getByRole('status')).toHaveTextContent('NaN')
  })

  it('reads an empty field as 0', () => {
    render(<Harness initial="" />)
    expect(screen.getByRole('status')).toHaveTextContent('0')
  })
})
