import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/sales.json'
import { VehicleSaleDownPayments } from './VehicleSaleDownPayments'

registerGermanUiForTests()

vi.mock('@/components/down-payments/DownPaymentsCard', () => ({
  DownPaymentsCard: (props: { blockedReason?: string }) => <p>{props.blockedReason ?? 'free'}</p>,
}))

afterEach(cleanup)

describe('VehicleSaleDownPayments tax case (AUT-4790)', () => {
  it.each([
    ['EXPORT', de.downPayments.taxFree],
    ['IC_SUPPLY', de.downPayments.taxFree],
    ['DOMESTIC', 'free'],
    [undefined, 'free'],
  ] as const)('tax case %s: %s', (taxCase, shown) => {
    render(<VehicleSaleDownPayments saleId="sale-1" isDraft deposit={null} sale={{ tax_case: taxCase }} />)

    expect(screen.getByText(shown)).toBeInTheDocument()
  })
})
