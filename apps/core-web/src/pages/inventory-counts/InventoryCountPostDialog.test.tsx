import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import deErrors from '../../../../../locales/de/errors.json'
import deInventory from '../../../../../locales/de/inventory.json'
import type { InventoryCount, InventoryCountPostingPreview } from '@/api/inventory-counts'
import { InventoryCountPostDialog, resolvePostingErrorMessage } from './InventoryCountPostDialog'

const { mockUsePreview } = vi.hoisted(() => ({
  mockUsePreview: vi.fn(),
}))

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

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
  countDateBookable: false,
  countDateLockedUntil: null,
  movementsSinceEffectiveDate: 0,
  alreadyBooked: [],
  blocked: [],
  blockedValue: '0',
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
  onRequestRecount?: (lineIds: string[]) => Promise<unknown>
  preview?: Partial<InventoryCountPostingPreview>
  refetch?: () => void
}) {
  mockUsePreview.mockReturnValue({ data: { ...previewData, ...overrides?.preview }, isError: false, refetch: overrides?.refetch })
  const onPost = overrides?.onPost ?? vi.fn().mockResolvedValue(undefined)
  const onOpenChange = overrides?.onOpenChange ?? vi.fn()
  render(
    <MemoryRouter>
    <InventoryCountPostDialog
      count={baseCount}
      open
      onOpenChange={onOpenChange}
      onPost={onPost}
      onRefetchStatus={overrides?.onRefetchStatus ?? vi.fn().mockResolvedValue('COMPLETED')}
      onRequestRecount={overrides?.onRequestRecount ?? vi.fn().mockResolvedValue(undefined)}
    />
    </MemoryRouter>,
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

  const blocked: InventoryCountPostingPreview['blocked'] = [
    {
      lineId: 'line-9',
      sku: 'OF-1',
      locationCode: 'A01',
      reservedQuantity: '4',
      quantityAfterPosting: '2',
      orders: [
        { kind: 'WORKSHOP', orderId: 'wo-1', orderNumber: 'WO-7', quantity: '3' },
        { kind: 'SALES', orderId: 'so-1', orderNumber: 'SO-8', quantity: '1' },
        { kind: 'TRANSFER', orderId: 't-1', orderNumber: 'TR-2026-0001', quantity: '1' },
      ],
    },
  ]
  const post = deInventory.inventoryCounts.post

  it('AUT-3152: names the blocked line with its orders as links and explains the difference to the page', () => {
    renderDialog({ preview: { blocked, blockedValue: '-92.00' } })

    const panel = screen.getByTestId('inventory-count-reserved-blocked')
    expect(panel).toHaveTextContent('OF-1 @ A01')
    expect(panel).toHaveTextContent('Reserviert 4, nach Buchung 2')
    expect(screen.getByRole('link', { name: 'Werkstattauftrag WO-7 (3)' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('link', { name: 'Kundenauftrag SO-8 (1)' })).toHaveAttribute('href', '/sales-orders/so-1')
    expect(screen.getByRole('link', { name: 'Umlagerung TR-2026-0001 (1)' })).toHaveAttribute('href', '/stock-transfers/t-1')
    expect(screen.getByTestId('inventory-count-reserved-difference')).toHaveTextContent(/3 Differenzen, davon 1 gesperrt \(-\s?€\s?92,00/)
    expect(screen.queryByRole('button', { name: deInventory.inventoryCounts.actions.post })).not.toBeInTheDocument()
  })

  it('AUT-3152: "Übrige buchen" sends the blocked lines to a recount and the toast opens it', async () => {
    const onPost = vi.fn().mockResolvedValue({ recountCount: { id: 'count-2', countNumber: 'IV-2' } })
    renderDialog({ onPost, preview: { blocked, blockedValue: '-92.00' } })

    fireEvent.click(screen.getByRole('button', { name: post.postOthers }))

    await waitFor(() => expect(onPost).toHaveBeenCalledWith({ recountLineIds: ['line-9'], postingDay: 'TODAY' }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '2 Korrekturen gebucht. Nachzählung IV-2 angelegt.',
        expect.objectContaining({ action: expect.objectContaining({ label: post.openRecount }) }),
      ),
    )
  })

  it('AUT-3152: with nothing left to book the primary action requests a recount of the blocked lines', async () => {
    const onRequestRecount = vi.fn().mockResolvedValue(undefined)
    renderDialog({ onRequestRecount, preview: { positionCount: 0, blocked, blockedValue: '-92.00' } })

    expect(screen.queryByRole('button', { name: post.postOthers })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.detail.requestRecount }))

    await waitFor(() => expect(onRequestRecount).toHaveBeenCalledWith(['line-9']))
  })

  describe('posting date (AUT-4893)', () => {
    const countDate = () => screen.getByRole('radio', { name: 'Stichtag 21.12.2026' })
    const today = () => screen.getByRole('radio', { name: /^Heute / })
    const submit = () => fireEvent.click(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post }))

    it.each([
      { choice: 'nothing', postingDay: 'COUNT_DATE', warns: 0 },
      { choice: 'today', postingDay: 'TODAY', warns: 1 },
    ])('proposes the count date in an open month and posts $postingDay after choosing $choice', async ({ choice, postingDay, warns }) => {
      const { onPost } = renderDialog({ preview: { countDateBookable: true } })
      expect(countDate()).toBeChecked()
      if (choice === 'today') fireEvent.click(today())
      expect(screen.queryAllByTestId('inventory-count-post-stichtag-warning')).toHaveLength(warns)

      submit()

      await waitFor(() => expect(onPost).toHaveBeenCalledWith({ recountLineIds: [], postingDay }))
    })

    it('says why a locked count date cannot be chosen and posts today', async () => {
      const { onPost } = renderDialog({ preview: { countDateLockedUntil: '2026-12-31' } })

      expect(countDate()).toBeDisabled()
      expect(countDate()).toHaveAccessibleDescription('Stichtag nicht wählbar: Zeitraum bis 31.12.2026 ist gesperrt.')
      expect(today()).toBeChecked()
      submit()

      await waitFor(() => expect(onPost).toHaveBeenCalledWith({ recountLineIds: [], postingDay: 'TODAY' }))
    })

    it('offers no choice when the count date is not in the past', () => {
      renderDialog()

      expect(screen.queryByRole('radio')).not.toBeInTheDocument()
      expect(screen.getByTestId('inventory-count-post-booking-date')).toHaveTextContent('Buchung mit heutigem Datum')
    })

    it('reads the preview again when the month was locked meanwhile', async () => {
      const refetch = vi.fn()
      renderDialog({ onPost: vi.fn().mockRejectedValue({ status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-12-31' } }), preview: { countDateBookable: true }, refetch })

      submit()

      await waitFor(() => expect(refetch).toHaveBeenCalled())
      expect(screen.getByTestId('inventory-count-post-error')).toBeInTheDocument()
    })
  })

  it('AUT-3152: without blocked lines there is no blocked panel and the button stays "Buchen"', () => {
    renderDialog()

    expect(screen.queryByTestId('inventory-count-reserved-blocked')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deInventory.inventoryCounts.actions.post })).toBeEnabled()
  })
})
