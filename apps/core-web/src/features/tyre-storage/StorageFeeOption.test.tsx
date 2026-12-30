import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'

import { StorageFeeOption } from './StorageFeeOption'

const vat = vi.hoisted(() => ({ rates: undefined as { FEE?: string } | undefined }))
vi.mock('@/api/workshop', () => ({ useWorkshopOrderVatRates: () => ({ data: vat.rates }) }))
vi.mock('@/api/tyre-storage', () => ({ useTyreStorageSettings: () => ({ data: undefined }) }))

registerGermanUiForTests()

const renderOption = () =>
  render(<StorageFeeOption id="fee" orderId="order-1" cents={3900} checked onChange={vi.fn()} />)

describe('StorageFeeOption (AUT-4195)', () => {
  afterEach(() => {
    cleanup()
    vat.rates = undefined
  })

  it.each([
    ['20.00', /€\s46,80 inkl\. MwSt\. \(€\s39,00 netto\)/],
    ['19.00', /€\s46,41 inkl\. MwSt\. \(€\s39,00 netto\)/],
  ])('names gross and net at the rate of the invoice (%s %%)', (rate, amount) => {
    vat.rates = { FEE: rate }
    renderOption()
    expect(screen.getByRole('checkbox', { name: amount })).toBeChecked()
  })

  it('says net, never a guessed gross, while the rate is not known', () => {
    renderOption()
    const option = screen.getByTestId('storage-fee-option')
    expect(option).toHaveTextContent(/€\s39,00 netto auf Auftrag/)
    expect(option).not.toHaveTextContent('inkl.')
  })
})
