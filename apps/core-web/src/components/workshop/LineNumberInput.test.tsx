import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { LineNumberInput } from './LineNumberInput'

afterEach(cleanup)

describe('LineNumberInput price display (AUT-2695)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })

  it('shows a whole price with two decimals and a comma', () => {
    render(<LineNumberInput kind='price' value={95} ariaLabel='Einzelpreis' onCommit={vi.fn()} />)
    expect(screen.getByLabelText('Einzelpreis')).toHaveValue('95,00')
  })

  it('keeps quantity and hours as plain numbers', () => {
    render(<LineNumberInput kind='qty' value={2} ariaLabel='Menge' onCommit={vi.fn()} />)
    expect(screen.getByLabelText('Menge')).toHaveValue('2')
  })

  it('does not save again when the formatted text is left unchanged', () => {
    const onCommit = vi.fn()
    render(<LineNumberInput kind='price' value={95} ariaLabel='Einzelpreis' onCommit={onCommit} />)
    fireEvent.blur(screen.getByLabelText('Einzelpreis'))
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('still parses a typed comma price', () => {
    const onCommit = vi.fn()
    render(<LineNumberInput kind='price' value={95} ariaLabel='Einzelpreis' onCommit={onCommit} />)
    const input = screen.getByLabelText('Einzelpreis')
    fireEvent.change(input, { target: { value: '12,5' } })
    fireEvent.blur(input)
    expect(onCommit).toHaveBeenCalledWith(12.5)
  })
})

describe('LineNumberInput refused save (AUT-3874)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })

  it('drops the refusal when the saved value is typed again', () => {
    const onCommit = vi.fn()
    const onRevert = vi.fn()
    render(
      <LineNumberInput kind='price' value={100} ariaLabel='Einzelpreis' onCommit={onCommit} onRevert={onRevert} serverError='Fehler' refusedValue={250} />,
    )
    const input = screen.getByLabelText('Einzelpreis')
    expect(input).toHaveValue('250,00')
    fireEvent.change(input, { target: { value: '100' } })
    fireEvent.blur(input)
    expect(onRevert).toHaveBeenCalledTimes(1)
    expect(onCommit).not.toHaveBeenCalled()
  })
})

describe('LineNumberInput open question (AUT-4827)', () => {
  it('shows the saved quantity again in the same field when the typed one is dropped', () => {
    const field = (typed?: number) => <LineNumberInput kind='qty' value={6} ariaLabel='Menge' onCommit={vi.fn()} refusedValue={typed} />
    const { rerender } = render(field())
    const input = screen.getByLabelText('Menge')
    fireEvent.change(input, { target: { value: '4' } })
    rerender(field(4))
    expect(input).toHaveValue('4')

    rerender(field())
    expect(input).toHaveValue('6')
    expect(input).toBeInTheDocument()
  })
})
