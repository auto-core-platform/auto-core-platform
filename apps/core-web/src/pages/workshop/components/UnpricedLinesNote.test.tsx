import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initI18n } from '@/lib/i18n'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import { UnpricedLinesNote } from './UnpricedLinesNote'
import { unpricedCheckoutLines } from './unpriced-lines'

const line = (rowKey: string, description: string, unitPrice: number) => ({ rowKey, lineItem: { description, unitPrice } })
const groups = (...lines: ReturnType<typeof line>[]) => [{ lines }] as unknown as GroupedCheckoutTask[]

function renderNote(value: GroupedCheckoutTask[]) {
  render(<UnpricedLinesNote lines={unpricedCheckoutLines(value)} testId='note' />)
}

describe('checkout note for lines without a price (AUT-4066)', () => {
  beforeEach(async () => {
    await initI18n()
  })
  afterEach(cleanup)

  it('WHEN lines cost nothing THEN the checkout counts and names them', () => {
    renderNote(groups(line('a', 'Ölwechsel', 0), line('b', 'Filter', 12), line('c', 'Altöl', 0)))
    const note = screen.getByTestId('note')
    expect(note).toHaveTextContent('2 Positionen ohne Preis')
    expect(note).toHaveTextContent('Ölwechsel')
    expect(note).not.toHaveTextContent('Filter')
  })

  it('WHEN a package text line is at 0 THEN only the real line without a price is named', () => {
    const text = { rowKey: 't', lineItem: { type: 'FEE', itemNo: 'TEXT', packageVersionId: 'pv-1', description: 'Pakettext', unitPrice: 0 } }
    renderNote(groups(text, line('a', 'Ölwechsel', 0)))
    const note = screen.getByTestId('note')
    expect(note).toHaveTextContent('1 Position ohne Preis')
    expect(note).not.toHaveTextContent('Pakettext')
  })

  it('WHEN a line is marked free THEN it is not named as without a price (AUT-4775)', () => {
    const free = { rowKey: 'f', lineItem: { description: 'Wischwasser', unitPrice: 0, isFreeOfCharge: true } }
    renderNote(groups(free, line('a', 'Ölwechsel', 0)))
    const note = screen.getByTestId('note')
    expect(note).toHaveTextContent('1 Position ohne Preis')
    expect(note).not.toHaveTextContent('Wischwasser')
  })

  it('WHEN every line has a price THEN there is no note', () => {
    renderNote(groups(line('b', 'Filter', 12)))
    expect(screen.queryByTestId('note')).not.toBeInTheDocument()
  })
})
