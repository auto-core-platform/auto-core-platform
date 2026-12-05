import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deVehicles } from '@/test/de-vehicles'
import { NoticeResolveDialog } from './NoticeResolveDialog'

const orders = [
  { id: 'o-1', order_number: 'WO-1', status: 'COMPLETED' },
  { id: 'o-2', order_number: 'WO-2', status: 'IN_PROGRESS' },
]

function setup(plannedOrderId: string | null) {
  const onConfirm = vi.fn()
  const onOpenChange = vi.fn()
  render(
    <NoticeResolveDialog
      open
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

    expect(screen.getByRole('dialog', { name: deVehicles.notices.resolveDialog.title })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.resolveDialog.confirm }))

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('o-2')
  })

  it('confirms without an order when none is planned', () => {
    const { onConfirm } = setup(null)

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.resolveDialog.confirm }))

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('closes on cancel without confirming', () => {
    const { onConfirm, onOpenChange } = setup(null)

    fireEvent.click(screen.getByRole('button', { name: deVehicles.notices.resolveDialog.cancel }))

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
