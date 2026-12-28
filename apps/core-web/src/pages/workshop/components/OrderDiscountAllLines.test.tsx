import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { DiscountTask } from '@/components/workshop/discount-all-lines'
import { initI18n } from '@/lib/i18n'
import { OrderDiscountAllLines } from './OrderDiscountAllLines'

vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole('ADMIN') }))

const tasks: DiscountTask[] = [
  { id: 't1', lines: [{ id: 'a', type: 'LABOR', itemNo: 'A', description: 'A', qty: 1, unitPrice: 100 }] },
]

function renderControl(lines: DiscountTask[] = tasks) {
  const onChange = vi.fn()
  render(<OrderDiscountAllLines tasks={lines} onTaskLineItemsChange={onChange} />)
  return onChange
}

const type = (value: string) => fireEvent.change(screen.getByLabelText('Rabatt auf alle Positionen'), { target: { value } })
const apply = () => screen.getByRole('button', { name: 'Anwenden' })

describe('OrderDiscountAllLines (AUT-3889)', () => {
  beforeEach(async () => {
    await initI18n()
  })
  afterEach(cleanup)

  it('WHEN a percent is applied THEN every task saves its discounted lines', () => {
    const onChange = renderControl()

    type('10')
    fireEvent.click(apply())

    expect(onChange).toHaveBeenCalledWith('t1', [expect.objectContaining({ lineDiscountPercent: 10 })])
  })

  it('WHEN the EUR amount is above the order THEN it is refused with the limit', () => {
    const onChange = renderControl()

    fireEvent.change(screen.getByRole('combobox', { name: 'Rabattart' }), { target: { value: 'FLAT_AMOUNT' } })
    type('100,01')

    expect(screen.getByRole('alert')).toHaveTextContent('100,00')
    expect(apply()).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('WHEN no line can take a discount THEN nothing is shown', () => {
    renderControl([{ id: 't1', lines: [] }])

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})
