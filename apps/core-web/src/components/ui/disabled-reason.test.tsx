import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from '@/components/ui/button'
import { DISABLED_REASON_MAX_LENGTH, DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import deCustomers from '../../../../../locales/de/customers.json'
import deFinance from '../../../../../locales/de/finance.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { deWorkshop } from '@/test/de-workshop'

function Action({ reason }: { reason: string | null }) {
  return (
    <div>
      <Button disabled={Boolean(reason)} aria-describedby={disabledReasonDescribedBy('reason-1', reason)}>Speichern</Button>
      <DisabledReason id="reason-1" reason={reason} />
    </div>
  )
}

describe('DisabledReason', () => {
  it('shows the reason as visible text under the disabled button and links it with aria-describedby', () => {
    render(<Action reason="Nachname ergänzen" />)
    const button = screen.getByRole('button', { name: 'Speichern' })
    expect(button).toBeDisabled()
    expect(button).not.toHaveAttribute('title')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Nachname ergänzen')
    expect(button).toHaveAccessibleDescription('Nachname ergänzen')
  })

  it('renders no reason line while the action is enabled', () => {
    render(<Action reason={null} />)
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Speichern' })).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('keeps every shipped reason to one short line', () => {
    const reasons = [
      ...Object.values(deWorkshop.orderIntake.reason),
      // Worst cases of the check-in footer: vehicle step, and review step with every confirmation missing.
      ...[['vehicle'], ['acknowledged', 'name', 'signature']].map((keys) =>
        deWorkshop.checkIn.complete.missing.replace(
          '{{fields}}',
          keys.map((key) => deWorkshop.checkIn.complete.fields[key as keyof typeof deWorkshop.checkIn.complete.fields]).join(', '),
        ),
      ),
      deWorkshop.mechanic.taskDetail.header.completeBlocked,
      // Worst case of the customer dialog: a private customer lacking every required field.
      deCustomers.dialog.blockedReason.replace(
        '{{fields}}',
        [deCustomers.dialog.firstName, deCustomers.dialog.lastName, deCustomers.dialog.street, deCustomers.dialog.zip, deCustomers.dialog.city].join(', '),
      ),
      ...Object.values(deInventory.tyreStorage.einlagern.reason),
      ...Object.values(deFinance.shortages.reason),
      deFinance.purchaseOrders.detail.receiveDialog.warehouseRequired,
      deFinance.purchaseOrders.detail.receiveDialog.quantityRequired,
      deFinance.purchaseOrders.detail.receiveDialog.overDelivery.pickDecision,
    ]
    for (const reason of reasons) expect(reason.length).toBeLessThanOrEqual(DISABLED_REASON_MAX_LENGTH)
  })
})
