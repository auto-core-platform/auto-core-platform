import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { deVehicleStock } from '@/test/de-vehicleStock'
import { PurchaseReversalDialog } from './PurchaseReversalDialog'

const texts = deVehicleStock.purchase.reversal

describe('PurchaseReversalDialog (AUT-3576)', () => {
  it.each([
    [true, false],
    [false, true],
  ])('with canCorrect=%s the correct button is disabled: %s', (canCorrect, disabled) => {
    render(<PurchaseReversalDialog open pending={false} canCorrect={canCorrect} onOpenChange={vi.fn()} onSubmit={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } })

    expect(screen.getByRole('button', { name: texts.confirmCorrect })).toHaveProperty('disabled', disabled)
    expect(screen.getByRole('button', { name: texts.confirm })).toBeEnabled()
    expect(screen.queryByText(texts.draftIncomplete) !== null).toBe(disabled)
  })
})
