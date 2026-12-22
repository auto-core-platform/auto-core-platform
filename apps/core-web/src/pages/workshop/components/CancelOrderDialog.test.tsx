import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CancelOrderDialog } from './CancelOrderDialog'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (key === 'statusMenu.dialog.returnLine') {
        return `${params?.quantity} ${params?.part} zurück nach ${params?.location}`
      }
      if (key === 'statusMenu.dialog.returnLineMissing') {
        return `${params?.quantity} ${params?.part} – Lagerplatz wählen`
      }
      if (key === 'statusMenu.dialog.missingBinReason') {
        return 'Lagerplatz für bereitgelegte Teile wählen.'
      }
      if (key === 'unit.quantity') {
        return `${params?.qty} ${params?.unit}`
      }
      if (key === 'unit.short.pcs') {
        return 'Stk.'
      }
      return key
    },
  }),
}))

describe('CancelOrderDialog (AUT-3124)', () => {
  it('shows staged parts with origin bin and allows confirming', () => {
    const onConfirm = vi.fn()
    render(
      <CancelOrderDialog
        open
        isCancelling={false}
        hasStagedParts
        stagedParts={[
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: { id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01' },
            defaultLocation: null,
            resolvedLocation: { id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01' },
            resolutionSource: 'origin',
          },
        ]}
        bins={[
          { id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01', type: 'bin' },
          { id: 'bin-b2', code: 'B-02', name: 'Regal B, Fach 02', type: 'bin' },
        ]}
        selectedLocations={{ 'res-1': 'bin-a1' }}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByText('2 Stk. 0 986 494 123 zurück nach Regal A, Fach 01')).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'statusMenu.dialog.confirm' })
    expect(confirm).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()

    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('disables confirm with DisabledReason when a staged part has no selected bin', () => {
    render(
      <CancelOrderDialog
        open
        isCancelling={false}
        hasStagedParts
        stagedParts={[
          {
            reservationId: 'res-1',
            lineItemId: 'line-1',
            itemNo: '0 986 494 123',
            description: 'Bremsbelagsatz',
            quantity: 2,
            unit: 'pcs',
            originLocation: null,
            defaultLocation: null,
            resolvedLocation: null,
            resolutionSource: 'none',
          },
        ]}
        bins={[{ id: 'bin-b2', code: 'B-02', name: 'Regal B, Fach 02', type: 'bin' }]}
        selectedLocations={{}}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )

    expect(screen.getByText('2 Stk. 0 986 494 123 – Lagerplatz wählen')).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'statusMenu.dialog.confirm' })
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Lagerplatz für bereitgelegte Teile wählen.')
    expect(confirm).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
  })
})
