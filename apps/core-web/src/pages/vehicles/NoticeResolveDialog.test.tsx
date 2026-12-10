import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deEnums from '../../../../../locales/de/enums.json' with { type: 'json' }
import { deVehicles } from '@/test/de-vehicles'
import { NoticeResolveDialog } from './NoticeResolveDialog'

const orders = [
  { id: 'o-1', order_number: 'WO-1', status: 'COMPLETED' },
  { id: 'o-2', order_number: 'WO-2', status: 'IN_PROGRESS' },
]

function setup(plannedOrderId: string | null, status: 'DONE' | 'DISMISSED' = 'DONE') {
  const onConfirm = vi.fn()
  const onOpenChange = vi.fn()
  render(
    <NoticeResolveDialog
      open
      status={status}
      plannedOrderId={plannedOrderId}
      orders={orders}
      busy={false}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
    />,
  )
  return { onConfirm, onOpenChange }
}

describe('NoticeResolveDialog', () => {
  beforeEach(async () => {
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it('confirms with the planned order pre-selected', () => {
    const { onConfirm } = setup('o-2')

    expect(
      screen.getByRole('dialog', {
        name: deVehicles.notices.resolveDialog.title,
      }),
    ).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', {
        name: deVehicles.notices.resolveDialog.confirm,
      }),
    )

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ orderId: 'o-2' })
  })

  const d = deVehicles.notices.resolveDialog

  async function pickReason(label: string) {
    fireEvent.click(screen.getByRole('combobox', { name: d.reason }))
    fireEvent.click(await screen.findByRole('option', { name: label }))
  }

  it('without an order asks for a reason and blocks confirming until one is chosen', async () => {
    const { onConfirm } = setup(null)
    const confirm = screen.getByRole('button', {
      name: d.confirm,
    }) as HTMLButtonElement

    expect(confirm.disabled).toBe(true)
    fireEvent.click(confirm)
    expect(onConfirm).not.toHaveBeenCalled()

    await pickReason(deEnums.vehicleNoticeResolutionReason.VEHICLE_SOLD)
    fireEvent.change(screen.getByLabelText(d.note), {
      target: { value: '  Export nach DE  ' },
    })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      orderId: null,
      reason: 'VEHICLE_SOLD',
      note: 'Export nach DE',
    })
  })

  it('a blank note is sent as none', async () => {
    const { onConfirm } = setup(null)

    await pickReason(deEnums.vehicleNoticeResolutionReason.OTHER)
    fireEvent.change(screen.getByLabelText(d.note), {
      target: { value: '   ' },
    })
    fireEvent.click(screen.getByRole('button', { name: d.confirm }))

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      orderId: null,
      reason: 'OTHER',
      note: undefined,
    })
  })

  it('dismissing hides the order choice and needs a reason', async () => {
    const { onConfirm } = setup('o-2', 'DISMISSED')

    expect(screen.getByRole('dialog', { name: d.dismissTitle })).toBeTruthy()
    expect(screen.queryByLabelText(d.order)).toBeNull()
    expect(
      (
        screen.getByRole('button', {
          name: d.dismissConfirm,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)

    await pickReason(deEnums.vehicleNoticeResolutionReason.NOT_AFFECTED)
    fireEvent.click(screen.getByRole('button', { name: d.dismissConfirm }))

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      orderId: null,
      reason: 'NOT_AFFECTED',
      note: undefined,
    })
  })

  it('closes on cancel without confirming', () => {
    const { onConfirm, onOpenChange } = setup(null)

    fireEvent.click(
      screen.getByRole('button', {
        name: deVehicles.notices.resolveDialog.cancel,
      }),
    )

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
