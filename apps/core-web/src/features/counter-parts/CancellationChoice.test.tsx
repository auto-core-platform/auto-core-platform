import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSales from '../../../../../locales/de/sales.json'
import type { CounterCancellation } from '@/api/counter-parts'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CancellationChoice } from './CancellationChoice'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/counter-parts', () => ({ useDecideCancellation: () => ({ mutate: vi.fn(), isPending: false }) }))

afterEach(cleanup)

const cancellation = (patch: Partial<CounterCancellation>): CounterCancellation =>
  ({
    purchaseOrderItemId: 'item-1',
    partName: 'Wischerblatt',
    purchaseOrderNumber: 'PO-2026-0007',
    receivedQuantity: '0',
    sent: true,
    ...patch,
  }) as CounterCancellation

const renderChoice = (patch: Partial<CounterCancellation>) =>
  render(<CancellationChoice cancellation={cancellation(patch)} />, { wrapper: MemoryRouter })

describe('CancellationChoice (AUT-4593)', () => {
  const texts = deSales.counterParts

  it('sends a sent order to the parts list for the two-step cancellation', () => {
    renderChoice({ sent: true })

    expect(screen.getByRole('link', { name: texts.requestCancellation })).toHaveAttribute('href', '/purchase-orders/shortages')
    expect(screen.queryByRole('button', { name: /Lieferantenbestellung|stornieren/i })).not.toBeInTheDocument()
  })

  it('cancels a draft here', () => {
    renderChoice({ sent: false })

    expect(screen.queryByRole('link', { name: texts.requestCancellation })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(3)
  })
})
