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

const chosen = { reason: 'DUPLICATE' as const, note: '', onReasonChange: vi.fn(), onNoteChange: vi.fn() }

describe('CancelOrderDialog customer notice (AUT-3784)', () => {
  const notice = (checked: boolean) => ({
    email: 'kunde@example.com',
    checked,
    message: '',
    onCheckedChange: vi.fn(),
    onMessageChange: vi.fn(),
  })
  const renderDialog = (props: Partial<Parameters<typeof CancelOrderDialog>[0]>) =>
    render(<CancelOrderDialog reason={chosen} open isCancelling={false} onClose={vi.fn()} onConfirm={vi.fn()} {...props} />)

  it('names the address and offers a message while ticked', () => {
    const value = notice(true)
    renderDialog({ customerNotice: value })

    expect(screen.getByText('kunde@example.com')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'statusMenu.dialog.message' }), { target: { value: 'Krank' } })
    expect(value.onMessageChange).toHaveBeenCalledWith('Krank')
    fireEvent.click(screen.getByRole('checkbox'))
    expect(value.onCheckedChange).toHaveBeenCalledWith(false)
  })

  it('hides the message when unticked', () => {
    renderDialog({ customerNotice: notice(false) })

    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(screen.queryByRole('textbox', { name: 'statusMenu.dialog.message' })).not.toBeInTheDocument()
  })

  it('AUT-4148: says to call when no address is confirmed and offers no mail', () => {
    renderDialog({ customerNotice: { ...notice(true), email: null } })

    expect(screen.getByTestId('cancel-order-call-customer')).toHaveTextContent('statusMenu.dialog.callCustomer')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('offers nothing without a notice', () => {
    renderDialog({ customerNotice: null })

    expect(screen.queryByTestId('cancel-order-customer-notice')).not.toBeInTheDocument()
  })

  it.each([
    [{ isLoadingPreview: true }, 'statusMenu.dialog.loadingReason'],
    [{ previewError: true }, 'statusMenu.dialog.loadErrorReason'],
  ])('blocks confirm with its reason while the offer is unknown (%o)', (props, reason) => {
    renderDialog(props)

    expect(screen.getByRole('button', { name: 'statusMenu.dialog.confirm' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
  })
})

describe('CancelOrderDialog (AUT-3124)', () => {
  it('shows staged parts with origin bin and allows confirming', () => {
    const onConfirm = vi.fn()
    render(
      <CancelOrderDialog
        reason={chosen}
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
        reason={chosen}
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

describe('CancelOrderDialog parts on order (AUT-4593)', () => {
  const part = {
    purchaseOrderItemId: 'item-1',
    workshopLineItemId: 'line-1',
    salesOrderItemId: null,
    partName: 'Bremsbeläge',
    sku: 'BP-1',
    vendorName: 'Stahlgruber',
    state: 'ORDERED' as const,
    expectedDate: null,
    quantity: '1',
    unit: 'pcs',
  }

  it('lists the part with its supplier and takes the wish', () => {
    const onWishChange = vi.fn()
    render(<CancelOrderDialog reason={chosen} open isCancelling={false} onClose={vi.fn()} onConfirm={vi.fn()} onOrder={{ parts: [part], wish: 'CANCEL', onWishChange }} />)

    expect(screen.getByTestId('on-order-parts')).toHaveTextContent('Stahlgruber')
    fireEvent.click(screen.getByRole('radio', { name: 'partCancellation.wish.ANY' }))
    expect(onWishChange).toHaveBeenCalledWith('ANY')
  })
})

describe('CancelOrderDialog for an accepted appointment (AUT-3915)', () => {
  const renderDialog = (checked: boolean, onChange = vi.fn()) =>
    render(
      <CancelOrderDialog reason={chosen} open isCancelling={false} isLoadingPreview keepAppointment={{ checked, onChange }} onClose={vi.fn()} onConfirm={vi.fn()} />,
    )

  it('asks whether the appointment stays; staying needs no preview and takes the intake back', () => {
    const onChange = vi.fn()
    renderDialog(true, onChange)

    expect(screen.getByRole('radio', { name: 'intakeUndo.keepYes' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'intakeUndo.action' })).toBeEnabled()
    fireEvent.click(screen.getByRole('radio', { name: 'intakeUndo.keepNo' }))
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('cancels as before once the appointment is given up', () => {
    renderDialog(false)

    expect(screen.getByRole('button', { name: 'statusMenu.dialog.confirm' })).toBeDisabled()
  })
})

describe('CancelOrderDialog reason and losses (AUT-4028)', () => {
  const renderDialog = (props: Partial<Parameters<typeof CancelOrderDialog>[0]> = {}) =>
    render(<CancelOrderDialog reason={chosen} open isCancelling={false} onClose={vi.fn()} onConfirm={vi.fn()} {...props} />)

  it('requires a reason and says so under the button', () => {
    renderDialog({ reason: { ...chosen, reason: null } })

    expect(screen.getByRole('button', { name: 'statusMenu.dialog.confirm' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('cancelUndo.reasonMissing')
  })

  it('takes a reason with one click and an optional note', () => {
    const value = { reason: null, note: '', onReasonChange: vi.fn(), onNoteChange: vi.fn() }
    renderDialog({ reason: value })

    expect(screen.getAllByRole('radio')).toHaveLength(4)
    fireEvent.click(screen.getByRole('radio', { name: 'cancelUndo.reasons.NO_SHOW' }))
    expect(value.onReasonChange).toHaveBeenCalledWith('NO_SHOW')
    fireEvent.change(screen.getByRole('textbox', { name: 'cancelUndo.note' }), { target: { value: 'Anruf' } })
    expect(value.onNoteChange).toHaveBeenCalledWith('Anruf')
  })

  it('names appointment, estimate and reserved parts that go away', () => {
    renderDialog({
      losses: {
        stagedParts: [],
        appointment: { startAt: '2030-01-08T08:00:00Z', bayName: 'Lift 2' },
        estimates: [{ versionNumber: 2, status: 'SENT' }],
        reservedParts: [{ lineItemId: 'line-1', description: 'Bremsbelagsatz', quantity: 2, unit: 'pcs' }],
      },
    })

    const losses = screen.getByTestId('cancel-order-losses')
    expect(losses).toHaveTextContent('Lift 2')
    expect(losses).toHaveTextContent('cancelUndo.estimate.SENT')
    expect(losses).toHaveTextContent('cancelUndo.reservedPart')
  })

  it('lists nothing when the order holds nothing', () => {
    renderDialog({ losses: { stagedParts: [], appointment: null, estimates: [], reservedParts: [] } })

    expect(screen.queryByTestId('cancel-order-losses')).not.toBeInTheDocument()
  })
})
