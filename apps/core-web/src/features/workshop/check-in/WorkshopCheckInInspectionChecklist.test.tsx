// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkshopCheckInInspectionChecklist } from './WorkshopCheckInInspectionChecklist'
import { createCheckInSendTurn } from './check-in-send'
import { CheckInChecklistContext, useCheckInChecklistSync } from './useCheckInChecklistSync'

const mutateAsync = vi.fn()
const refetchRecord = vi.fn()
const refetchInspection = vi.fn()
const toastError = vi.fn()
let items: Array<{ id: string; label_snapshot: string; passed: boolean | null; notes: string | null; is_required?: boolean }> = []

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/lib/i18n', () => ({
  ensureNamespaceLoaded: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: { error: (...args: unknown[]) => toastError(...args) },
}))
vi.mock('@/api/workshop-check-in', () => ({
  workshopCheckInKeys: { record: (id: string) => ['check-in', 'record', id] },
  useWorkshopCheckIn: () => ({
    isError: false,
    data: {
      id: 'ci-1',
      revision: 2,
      inspection_id: 'insp-1',
      status: 'DRAFT',
    },
    refetch: refetchRecord,
  }),
  useWorkshopCheckInInspection: () => ({
    isError: false,
    data: {
      title: 'Annahme-Check',
      items,
    },
    refetch: refetchInspection,
  }),
  useUpdateWorkshopCheckInInspection: () => ({
    isPending: false,
    mutateAsync,
  }),
}))

beforeEach(() => {
  items = [{ id: 'item-1', label_snapshot: 'Warnweste', passed: null, notes: null }]
})

const turn = createCheckInSendTurn()

function Harness({ onRevisionConflict, showRequiredErrors }: { onRevisionConflict?: () => void; showRequiredErrors?: boolean }) {
  const checklist = useCheckInChecklistSync({ orderId: 'order-1', turn, scope: null, onRevisionConflict })
  return (
    <CheckInChecklistContext value={checklist}>
      <WorkshopCheckInInspectionChecklist orderId="order-1" showRequiredErrors={showRequiredErrors} />
    </CheckInChecklistContext>
  )
}

function renderChecklist(onRevisionConflict?: () => void, showRequiredErrors?: boolean) {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness onRevisionConflict={onRevisionConflict} showRequiredErrors={showRequiredErrors} />
    </QueryClientProvider>,
  )
}

describe('WorkshopCheckInInspectionChecklist save errors', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    refetchRecord.mockResolvedValue({ data: { revision: 3 } })
    refetchInspection.mockResolvedValue({ data: {} })
  })

  it('refreshes the record and opens the conflict flow on CHECK_IN_CONFLICT', async () => {
    mutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('stale'), { status: 409, code: 'CHECK_IN_CONFLICT' }),
    )
    const onRevisionConflict = vi.fn()
    renderChecklist(onRevisionConflict)

    fireEvent.click(
      screen.getByRole('button', { name: 'checkIn.inspection.failAria' }),
    )

    await waitFor(() => expect(onRevisionConflict).toHaveBeenCalledTimes(1))
    expect(refetchRecord).toHaveBeenCalled()
    expect(screen.queryByText('checkIn.inspection.description')).not.toBeInTheDocument()
    expect(refetchInspection).toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('shows a toast for other save failures', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('boom'))
    const onRevisionConflict = vi.fn()
    renderChecklist(onRevisionConflict)

    fireEvent.click(
      screen.getByRole('button', { name: 'checkIn.inspection.failAria' }),
    )

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('checkIn.inspection.saveError'),
    )
    expect(onRevisionConflict).not.toHaveBeenCalled()
  })

  describe('Alle OK', () => {
    it('sets every unset item to OK in one save', async () => {
      items = [
        { id: 'a', label_snapshot: 'A', passed: null, notes: null },
        { id: 'b', label_snapshot: 'B', passed: null, notes: null },
      ]
      mutateAsync.mockResolvedValue(undefined)
      renderChecklist()
      fireEvent.click(screen.getByRole('button', { name: 'checkIn.inspection.passAll' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync.mock.calls[0][0].items).toEqual([
        { id: 'a', passed: true },
        { id: 'b', passed: true },
      ])
    })

    it('keeps items already marked Mangel', async () => {
      items = [
        { id: 'a', label_snapshot: 'A', passed: false, notes: null },
        { id: 'b', label_snapshot: 'B', passed: null, notes: null },
      ]
      mutateAsync.mockResolvedValue(undefined)
      renderChecklist()
      fireEvent.click(screen.getByRole('button', { name: 'checkIn.inspection.passAll' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync.mock.calls[0][0].items).toEqual([{ id: 'b', passed: true }])
    })

    it('saves a single item switch to Mangel on its own', async () => {
      items = [
        { id: 'a', label_snapshot: 'A', passed: true, notes: null },
        { id: 'b', label_snapshot: 'B', passed: true, notes: null },
      ]
      mutateAsync.mockResolvedValue(undefined)
      renderChecklist()
      fireEvent.click(screen.getAllByRole('button', { name: 'checkIn.inspection.failAria' })[0])
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync.mock.calls[0][0].items).toEqual([{ id: 'a', passed: false }])
    })

    it('hides the button when nothing is unset', () => {
      items = [{ id: 'a', label_snapshot: 'A', passed: true, notes: null }]
      renderChecklist()
      expect(screen.queryByRole('button', { name: 'checkIn.inspection.passAll' })).toBeNull()
    })
  })
})

describe('WorkshopCheckInInspectionChecklist required items', () => {
  const required = [
    { id: 'a', label_snapshot: 'Warnweste', passed: null, notes: null, is_required: true },
    { id: 'b', label_snapshot: 'Radio', passed: null, notes: null, is_required: false },
    { id: 'c', label_snapshot: 'Reserverad', passed: false, notes: null, is_required: true },
    { id: 'd', label_snapshot: 'Wagenheber', passed: null, notes: null, is_required: true },
  ]

  it('shows no required error when opened and focuses the first item', () => {
    items = required
    renderChecklist()
    expect(screen.queryAllByTestId('check-in-item-required-error')).toHaveLength(0)
    expect(document.activeElement).toBe(
      screen.getAllByRole('button', { name: 'checkIn.inspection.passAria' })[0],
    )
  })

  it('does not mark an item left without use (programmatic focus, tap elsewhere, window blur)', () => {
    items = required
    renderChecklist()
    const rows = screen.getAllByRole('listitem')
    fireEvent.blur(rows[0], { relatedTarget: document.body })
    fireEvent.blur(rows[0], { relatedTarget: null })
    fireEvent.pointerDown(rows[0])
    fireEvent.blur(rows[0], { relatedTarget: null })
    expect(screen.queryAllByTestId('check-in-item-required-error')).toHaveLength(0)
  })

  it('marks only the required item without a verdict that the user used and left', () => {
    items = required
    renderChecklist()
    const rows = screen.getAllByRole('listitem')
    fireEvent.keyDown(rows[0], { key: 'Tab' })
    fireEvent.blur(rows[0], { relatedTarget: rows[3] })
    const errors = screen.getAllByTestId('check-in-item-required-error')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toHaveTextContent('checkIn.inspection.requiredError')
    expect(rows[0]).toContainElement(errors[0])
  })

  it('does not mark an optional or decided item when left', () => {
    items = required
    renderChecklist()
    const rows = screen.getAllByRole('listitem')
    fireEvent.keyDown(rows[1], { key: 'Tab' })
    fireEvent.keyDown(rows[2], { key: 'Tab' })
    fireEvent.blur(rows[1], { relatedTarget: rows[2] })
    fireEvent.blur(rows[2], { relatedTarget: rows[3] })
    expect(screen.queryAllByTestId('check-in-item-required-error')).toHaveLength(0)
  })

  it('marks every open required item once Weiter was attempted', () => {
    items = required
    renderChecklist(undefined, true)
    expect(screen.getAllByTestId('check-in-item-required-error')).toHaveLength(2)
  })

  it('does not steal focus from a field the user already works in', () => {
    items = required
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    renderChecklist()
    expect(document.activeElement).toBe(input)
    input.remove()
  })
})
