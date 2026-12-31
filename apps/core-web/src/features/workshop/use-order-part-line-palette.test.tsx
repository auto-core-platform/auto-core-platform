import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useOrderPartLinePalette } from './use-order-part-line-palette'
import { getSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { changeUiLanguage } from '@/lib/i18n'
import { toast } from 'sonner'
import * as partLinesApi from '@/api/workshop-part-lines'

const accessRole = vi.hoisted(() => ({ current: 'SALES' }))

vi.mock('@/api/workshop-part-lines')
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(accessRole.current as never) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const order = {
  id: 'order-1',
  tasks: [
    {
      id: 'task-1',
      lineItems: [
        {
          id: 'staged',
          type: 'PART',
          qty: 2,
          itemNo: 'BP-1',
          description: 'Bremsbelag',
          catalogItemId: 'c1',
          partExecutionStatus: 'STAGED',
          blocksCompletion: true,
        },
        {
          id: 'requested',
          type: 'PART',
          qty: 1,
          itemNo: 'WB-1',
          description: 'Wischerblatt',
          catalogItemId: null,
          partExecutionStatus: 'REQUESTED',
          blocksCompletion: true,
        },
        {
          id: 'picked',
          type: 'PART',
          qty: 1,
          itemNo: 'XX-1',
          description: 'Fertig',
          partExecutionStatus: 'CONSUMED',
          blocksCompletion: false,
        },
      ],
    },
  ],
} as never

describe('useOrderPartLinePalette', () => {
  beforeEach(async () => {
    accessRole.current = 'SALES'
    await changeUiLanguage('de')
    const mutation = {
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    }
    vi.mocked(partLinesApi.useIssueWorkshopPartLine).mockReturnValue(mutation as never)
    vi.mocked(partLinesApi.useReturnStagedWorkshopPartLine).mockReturnValue(mutation as never)
    vi.mocked(partLinesApi.useCancelWorkshopPartRequest).mockReturnValue(mutation as never)
    vi.mocked(partLinesApi.useUndoIssueWorkshopPartLine).mockReturnValue(mutation as never)
  })
  afterEach(cleanup)

  it('opens the dialog for a partly staged line without a usable bin and returns nothing yet', async () => {
    const partly = {
      id: 'order-1',
      tasks: [
        {
          id: 'task-1',
          lineItems: [
            {
              id: 'partly',
              type: 'PART',
              qty: 5,
              stagedQty: 2,
              itemNo: 'OF-1',
              description: 'Ölfilter',
              catalogItemId: 'c2',
              partExecutionStatus: 'PENDING_PICK',
              blocksCompletion: true,
            },
          ],
        },
      ],
    } as never
    const { result } = renderHook(() => useOrderPartLinePalette(partly, false))

    await waitFor(() => expect(getSelectionPaletteSection()).not.toBeNull())
    const items = getSelectionPaletteSection()!.items
    // AUT-4106: what lies ready can be issued already, the rest stays in picking.
    expect(items.map((item) => item.label)).toEqual(['Entnehmen', 'Zurück ins Lager'])

    act(() => items[1]!.children![0]!.onSelect())

    expect(result.current.returnTarget?.line.id).toBe('partly')
    expect(partLinesApi.useReturnStagedWorkshopPartLine).not.toHaveBeenCalled()
  })

  it('asks for a bin only when the server needs one to undo an issue (AUT-631)', async () => {
    const issued = {
      id: 'order-1',
      tasks: [{ id: 'task-1', lineItems: [{ id: 'issued', type: 'PART', qty: 1, consumedQty: 1, itemNo: 'OF-1' }] }],
    } as never
    const mutateAsync = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(
        Object.assign(new Error('refused'), { data: { code: 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED' } }),
      )
    vi.mocked(partLinesApi.useUndoIssueWorkshopPartLine).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(toast.error).mockClear()
    const { result } = renderHook(() => useOrderPartLinePalette(issued, false))
    await waitFor(() => expect(getSelectionPaletteSection()).not.toBeNull())
    const undo = () => act(async () => getSelectionPaletteSection()!.items[0]!.children![0]!.onSelect())

    await undo()
    expect(result.current.undoBinTarget).toBeNull()
    await undo()
    await waitFor(() => expect(result.current.undoBinTarget?.line.id).toBe('issued'))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('offers no undo on a finished order, where a lower quantity returns the parts (AUT-4827)', async () => {
    const issued = (status: string) =>
      ({
        id: 'order-1',
        status,
        tasks: [{ id: 'task-1', lineItems: [{ id: 'issued', type: 'PART', qty: 1, consumedQty: 1, itemNo: 'OF-1' }] }],
      }) as never
    const { rerender } = renderHook(({ status }) => useOrderPartLinePalette(issued(status), false), {
      initialProps: { status: 'IN_PROGRESS' },
    })
    await waitFor(() => expect(getSelectionPaletteSection()).not.toBeNull())

    rerender({ status: 'COMPLETED' })
    await waitFor(() => expect(getSelectionPaletteSection()).toBeNull())
  })

  it('offers one Entnehmen entry per staged part and one cancel entry per open request', async () => {
    renderHook(() => useOrderPartLinePalette(order, false))

    await waitFor(() => expect(getSelectionPaletteSection()).not.toBeNull())
    const items = getSelectionPaletteSection()!.items
    expect(items.map((item) => item.label)).toEqual(['Entnehmen', 'Anforderung stornieren'])
    expect(items[0]!.children!.map((child) => child.label)).toEqual(['BP-1 Bremsbelag × 2'])
    expect(items[1]!.children!.map((child) => child.label)).toEqual(['WB-1 Wischerblatt × 1'])
  })

  it('offers "Rückgängig" in the toast after the palette issues a part (AUT-2708)', async () => {
    renderHook(() => useOrderPartLinePalette(order, false))
    await waitFor(() => expect(getSelectionPaletteSection()).not.toBeNull())
    const child = getSelectionPaletteSection()!.items[0]!.children![0]!

    await (child.onSelect as unknown as () => Promise<void> | void)()

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(vi.mocked(toast.success).mock.calls[0]![1]).toMatchObject({
      duration: 10_000,
      action: { label: 'Rückgängig' },
    })
  })

  it('publishes nothing for a locked order', async () => {
    renderHook(() => useOrderPartLinePalette(order, true))

    await waitFor(() => expect(getSelectionPaletteSection()).toBeNull())
  })
})
