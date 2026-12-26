import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as api from '@/api/purchase-replacements'
import type { PurchaseOrder } from '@/api/types'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReplacementLineActionsContext } from './replacement-line-actions'
import { ReplacementNotes } from './ReplacementNotes'
import { usePartReplacement } from './usePartReplacement'

registerGermanUiForTests()
const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/purchase-replacements')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const link = (itemId: string, sku: string) => ({ replacementId: 'r-1', itemId, sku, name: sku, quantity: 4 })
const oldLine = { id: 'item-a', catalog_item: { sku: 'A-1' }, quantity: 0, quantity_received: 0, quantity_replaced: 4, replaced_by: [link('item-b', 'B-2')], replaces: [] }
const newLine = { id: 'item-b', catalog_item: { sku: 'B-2' }, quantity: 4, quantity_received: 0, quantity_replaced: 0, replaced_by: [], replaces: [link('item-a', 'A-1')] }
const po = { id: 'po-1', status: 'SENT', items: [oldLine, newLine] } as unknown as PurchaseOrder
const undo = vi.fn()

function Lines({ order }: { order: PurchaseOrder }) {
  const replacement = usePartReplacement(order)
  return (
    <ReplacementLineActionsContext.Provider value={replacement.lineActions}>
      {order.items.map((item) => (
        <ReplacementNotes key={item.id} item={item} />
      ))}
      <span data-testid="chosen">{replacement.itemId}</span>
      <EntityActionConfirmHost />
    </ReplacementLineActionsContext.Provider>
  )
}

function show(order: PurchaseOrder = po) {
  vi.mocked(api.useUndoReplacement).mockReturnValue({ mutate: undo } as unknown as ReturnType<typeof api.useUndoReplacement>)
  render(<Lines order={order} />)
}

afterEach(() => {
  cleanup()
  role.current = 'ADMIN'
  undo.mockReset()
})

describe('ReplacementNotes', () => {
  it('names both directions and offers replace only on the open line', () => {
    show()
    expect(screen.getByText('Ersetzt durch B-2 (4)')).toBeInTheDocument()
    expect(screen.getByText('Ersetzt A-1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Teil ersetzen B-2' }))
    expect(screen.getByTestId('chosen')).toHaveTextContent('item-b')
    expect(screen.queryByRole('button', { name: 'Teil ersetzen A-1' })).not.toBeInTheDocument()
  })

  it('undoes a replacement after the confirmation', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Ersatz rückgängig B-2' }))
    expect(undo).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Ersatz rückgängig' }))
    expect(undo).toHaveBeenCalledWith({ orderId: 'po-1', replacementId: 'r-1' }, expect.anything())
  })

  it('offers no undo once the new part arrived', () => {
    show({ ...po, items: [{ ...po.items[1], quantity_received: 1 }] })
    expect(screen.queryByRole('button', { name: /Ersatz rückgängig/ })).not.toBeInTheDocument()
  })

  it('shows only the notes without the receiving permission', () => {
    role.current = 'TECH'
    show()
    expect(screen.getByText('Ersetzt A-1')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
