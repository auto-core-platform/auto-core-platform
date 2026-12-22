import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import deErrors from '../../../../../locales/de/errors.json'
import deInventory from '../../../../../locales/de/inventory.json'
import type { InventoryCount, InventoryCountPostingPreview } from '@/api/inventory-counts'
import { InventoryCountPostDialog, resolvePostingErrorMessage } from './InventoryCountPostDialog'

const { mockUsePreview } = vi.hoisted(() => ({
  mockUsePreview: vi.fn(),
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

function renderDialog(overrides?: {
  onPost?: () => Promise<unknown>
  onOpenChange?: (open: boolean) => void
  onRefetchStatus?: () => Promise<InventoryCount['status'] | undefined>
}) {
  mockUsePreview.mockReturnValue({ data: previewData, isError: false })
  const onPost = overrides?.onPost ?? vi.fn().mockResolvedValue(undefined)
  const onOpenChange = overrides?.onOpenChange ?? vi.fn()
  render(
    <InventoryCountPostDialog
      count={baseCount}
      open
      onOpenChange={onOpenChange}
      onPost={onPost}
      onRefetchStatus={overrides?.onRefetchStatus ?? vi.fn().mockResolvedValue('COMPLETED')}
      onRequestRecount={vi.fn().mockResolvedValue(undefined)}
    />,
  )
  return { onPost, onOpenChange }
}

const messages = {
  aborted: deInventory.inventoryCounts.errors.postFailed,
  unknownOutcome: deInventory.inventoryCounts.errors.postOutcomeUnknown,
}

describe('InventoryCountPostDialog', () => {
  it.each([
    {
      label: 'API 500 with HTTP_500 wire code',
      error: { status: 500, data: { code: 'HTTP_500', message: 'Transaction timeout' } },
      expected: messages.aborted,
    },
    {
      label: 'API 500 without body code',
      error: { status: 500 },
      expected: messages.aborted,
    },
    {
      label: 'domain error code (409)',
      error: { status: 409, data: { code: 'INVENTORY_COUNT_FOUR_EYES_REQUIRED' } },
      expected: deErrors.codes.INVENTORY_COUNT_FOUR_EYES_REQUIRED,
    },
    {
      label: 'proxy 502 Bad Gateway',
      error: { status: 502 },
      expected: messages.unknownOutcome,
    },
    {
      label: 'proxy 504 Gateway Timeout',
      error: { status: 504 },
      expected: messages.unknownOutcome,
    },
    {
      label: 'network drop without HTTP status',
      error: new Error('Failed to fetch'),
      expected: messages.unknownOutcome,
    },
  ])('WHEN posting fails with $label THEN resolves the expected outcome message', ({ error, expected }) => {
    expect(resolvePostingErrorMessage(error, messages)).toBe(expected)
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
  it.each([
    { label: 'still COMPLETED', status: 'COMPLETED' as const, expected: messages.aborted },
    { label: 'unreadable', status: undefined, expected: messages.unknownOutcome },
  ])('WHEN posting fails with 500 and the count is $label THEN shows the matching message', async ({ status, expected }) => {
    renderDialog({
      onPost: vi.fn().mockRejectedValue({ status: 500 }),
      onRefetchStatus: vi.fn().mockResolvedValue(status),
    })

    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    await waitFor(() => {
      expect(screen.getByTestId('inventory-count-post-error')).toHaveTextContent(expected)
    })
  })

  it('WHEN posting fails with 500 after the commit THEN closes the dialog without claiming nothing was posted', async () => {
    const onOpenChange = vi.fn()
    renderDialog({
      onPost: vi.fn().mockRejectedValue({ status: 500 }),
      onRefetchStatus: vi.fn().mockResolvedValue('POSTED'),
      onOpenChange,
    })

    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
    expect(screen.queryByTestId('inventory-count-post-error')).not.toBeInTheDocument()
  })
})
