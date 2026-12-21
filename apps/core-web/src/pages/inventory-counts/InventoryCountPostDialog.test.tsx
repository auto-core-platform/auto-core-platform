import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import type { InventoryCount, InventoryCountPostingPreview } from '@/api/inventory-counts'
import { InventoryCountPostDialog } from './InventoryCountPostDialog'

const { toastSuccess, toastError, mockUsePreview } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  mockUsePreview: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
  },
}))

vi.mock('@/api/inventory-counts', () => ({
  useInventoryCountPostingPreview: (...args: unknown[]) => mockUsePreview(...args),
}))

const previewData: InventoryCountPostingPreview = {
  positionCount: 2,
  totalValue: '15.00',
  surplusCount: 1,
  surplusValue: '25.00',
  shortageCount: 1,
  shortageValue: '-10.00',
  topDeviations: [],
  effectiveDate: '2026-12-21',
  movementsSinceEffectiveDate: 0,
  alreadyBooked: [],
}

const baseCount: InventoryCount = {
  id: 'count-1',
  countNumber: 'INV-1',
  siteId: 'site-1',
  status: 'COMPLETED',
  scope: 'SITE',
  itemIds: [],
  blindCount: false,
  effectiveDate: '2026-12-21',
  version: 1,
  finishedCounterIds: [],
  createdAt: '2026-12-21T08:00:00.000Z',
  openedAt: '2026-12-21T08:05:00.000Z',
  completedAt: '2026-12-21T09:00:00.000Z',
  postedAt: null,
  cancelledAt: null,
  cancelReason: null,
  lineCount: 2,
  countedLineCount: 2,
  lines: [],
}

function renderDialog(overrides?: { onPost?: () => Promise<unknown>; onOpenChange?: (open: boolean) => void }) {
  mockUsePreview.mockReturnValue({ data: previewData, isError: false })
  const onPost = overrides?.onPost ?? vi.fn().mockResolvedValue(undefined)
  const onOpenChange = overrides?.onOpenChange ?? vi.fn()
  render(
    <InventoryCountPostDialog
      count={baseCount}
      open
      onOpenChange={onOpenChange}
      onPost={onPost}
      onRequestRecount={vi.fn().mockResolvedValue(undefined)}
    />,
  )
  return { onPost, onOpenChange }
}

describe('InventoryCountPostDialog', () => {
  it('WHEN posting is in flight THEN progress indicator is shown and actions are disabled', async () => {
    let resolvePost!: () => void
    const onPost = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePost = resolve
        }),
    )
    const { onOpenChange } = renderDialog({ onPost })

    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    expect(screen.getByTestId('inventory-count-post-progress')).toBeInTheDocument()
    const busyButton = screen.getByRole('button', { name: new RegExp(deInventory.inventoryCounts.post.postingAction) })
    expect(busyButton).toBeDisabled()
    expect(busyButton).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeDisabled()

    resolvePost()
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
    expect(toastSuccess).toHaveBeenCalled()
  })

  it('WHEN posting fails without domain code THEN fallback error is shown inline', async () => {
    const onPost = vi.fn().mockRejectedValue(new Error('504 Gateway Timeout'))
    const { onOpenChange } = renderDialog({ onPost })

    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    await waitFor(() => {
      expect(screen.getByTestId('inventory-count-post-error')).toHaveTextContent(deInventory.inventoryCounts.errors.postFailed)
    })
    expect(toastError).toHaveBeenCalledWith(deInventory.inventoryCounts.errors.postFailed)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('WHEN server rejects with blocked lines THEN blocked lines replace the summary', async () => {
    const error = Object.assign(new Error('blocked'), {
      data: {
        code: 'INVENTORY_COUNT_POSTING_BELOW_RESERVED',
        blockedLines: 'SKU-1 @ A1',
      },
    })
    const onPost = vi.fn().mockRejectedValue(error)
    renderDialog({ onPost })

    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    await waitFor(() => {
      expect(screen.getByTestId('inventory-count-blocked')).toHaveTextContent('SKU-1 @ A1')
    })
  })
})
