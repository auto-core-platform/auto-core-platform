import { renderHook, act } from '@testing-library/react'
import { getRefusedLineValue, useTaskLineItemError } from '@/lib/task-line-item-errors'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  useWorkshopTaskLineItems,
  buildUiLineItems,
  buildApiLineItemsPayload,
  type TaskLineItemInput,
} from './useWorkshopTaskLineItems'
import { toTaskLineItems } from '../components/TaskList'
import * as workshopApi from '@/api/workshop'
import { toast } from 'sonner'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { deWorkshop } from '@/test/de-workshop'
import { clearTaskLineConflicts, useTaskLineConflicts } from '@/lib/task-line-conflicts'

const taskLineItemsToast = deWorkshop.taskLineItems.toast

function createUpdatedOrder(lineItemsVersion: number): WorkshopOrder {
  return {
    id: 'order-1',
    tasks: [
      {
        id: 'task-1',
        title: 'Task 1',
        status: 'IN_PROGRESS',
        done: false,
        lineItemsVersion,
        lineItems: [],
      },
    ],
  } as unknown as WorkshopOrder
}

const mockInvalidateQueries = vi.fn()
const mockReduceIssued = vi.hoisted(() => vi.fn())

vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return {
    ...actual,
    useReplaceWorkshopTaskLineItems: vi.fn(),
  }
})
vi.mock('@/api/workshop-part-lines', () => ({
  useReduceIssuedWorkshopPartLine: () => ({ mutateAsync: mockReduceIssued, isPending: false }),
}))
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: mockInvalidateQueries,
      getQueryData: () => undefined,
    }),
  }
})
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

describe('useWorkshopTaskLineItems', () => {
  const mockMutateAsync = vi.fn().mockResolvedValue({})

  beforeEach(() => {
    clearTaskLineConflicts('task-1')
    vi.clearAllMocks()
    vi.mocked(workshopApi.useReplaceWorkshopTaskLineItems).mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
    } as unknown as ReturnType<
      typeof workshopApi.useReplaceWorkshopTaskLineItems
    >)
  })

  describe('pure helpers', () => {
    it('buildUiLineItems generates fallback IDs for items without ID', () => {
      const input: TaskLineItemInput[] = [
        {
          type: 'PART',
          itemNo: 'P-1',
          description: 'Filter',
          qty: 1,
          unitPrice: 20,
        },
        {
          id: 'existing-id',
          type: 'LABOR',
          itemNo: 'L-1',
          description: 'Labor',
          qty: 2,
          unitPrice: 50,
          standardAw: 2.5,
        },
      ]

      const uiItems = buildUiLineItems('task-1', input)
      expect(uiItems[0].id).toBe('tmp-task-1-0')
      expect(uiItems[1].id).toBe('existing-id')
      expect(uiItems[1].standardAw).toBe(2.5)
      expect(uiItems[0].actualHours).toBeNull()
    })

    it('keeps a cancelled line cancelled through the optimistic override', () => {
      const ui = buildUiLineItems('task-1', [
        { id: '8c1f6c8e-0000-4000-8000-000000000002', type: 'PART', itemNo: 'B', description: 'b', qty: 0, unitPrice: 1, partExecutionStatus: 'CANCELLED' },
      ])
      expect(ui[0].partExecutionStatus).toBe('CANCELLED')
      expect(buildApiLineItemsPayload(ui as TaskLineItemInput[])).toEqual([])
    })

    it('buildApiLineItemsPayload sends the VAT rate and reason of a line (AUT-4368)', () => {
      const line = { id: 'id-1', type: 'FEE' as const, itemNo: 'G', description: 'g', qty: 1, unitPrice: 1 }
      const [zero, plain, unknown] = buildApiLineItemsPayload([
        { ...line, taxRate: 0, taxReason: 'Fee' },
        { ...line, id: 'id-2', taxRate: 20 },
        { ...line, id: 'id-3' },
      ])
      expect(zero).toMatchObject({ taxRate: 0, taxReason: 'Fee' })
      expect(plain).toMatchObject({ taxRate: 20, taxReason: null })
      expect(unknown).not.toHaveProperty('taxRate')
    })

    it('buildApiLineItemsPayload sends reason, account and gross amount of a new deduction only (AUT-4378)', () => {
      const line = {
        type: 'FEE' as const,
        itemNo: 'Card',
        description: 'Card',
        qty: 1,
        unitPrice: -23.8,
        grossUnitPrice: -23.8,
        deductionReason: 'Redeemed',
        revenueGroupId: 7,
      }
      const [created, saved] = buildApiLineItemsPayload([
        { ...line, id: 'li-new' },
        { ...line, id: '8c1f6c8e-0000-4000-8000-000000000001' },
      ])
      expect(created).toMatchObject({ grossUnitPrice: -23.8, deductionReason: 'Redeemed', revenueGroupId: 7 })
      expect(saved).not.toHaveProperty('deductionReason')
      expect(saved).not.toHaveProperty('grossUnitPrice')
    })

    it('buildApiLineItemsPayload never sends cancelled lines', () => {
      const payload = buildApiLineItemsPayload([
        { id: '8c1f6c8e-0000-4000-8000-000000000001', type: 'PART', itemNo: 'A', description: 'a', qty: 2, unitPrice: 1 },
        { id: '8c1f6c8e-0000-4000-8000-000000000002', type: 'PART', itemNo: 'B', description: 'b', qty: 0, unitPrice: 1, partExecutionStatus: 'CANCELLED' },
      ])
      expect(payload.map((item) => item.itemNo)).toEqual(['A'])
    })

    it('buildApiLineItemsPayload sends the time source only for new lines (AUT-4329)', () => {
      const line = {
        type: 'LABOR' as const,
        itemNo: 'BRK',
        description: 'Brakes',
        qty: 1,
        unitPrice: 90,
        standardTimeSource: 'CHOSEN' as const,
        standardTimeFitmentId: 'fit-1',
      }
      const [created, saved] = buildApiLineItemsPayload([
        { ...line, id: 'li-task-1' },
        { ...line, id: '8c1f6c8e-0000-4000-8000-000000000001' },
      ])
      expect(created).toMatchObject({ standardTimeSource: 'CHOSEN', standardTimeFitmentId: 'fit-1' })
      expect(saved).not.toHaveProperty('standardTimeSource')
      expect(saved).not.toHaveProperty('standardTimeFitmentId')
    })

    it('buildApiLineItemsPayload sends the stock link only for new part lines', () => {
      const payload = buildApiLineItemsPayload([
        { id: 'li-task-1', type: 'PART', itemNo: 'A', description: 'a', qty: 1, unitPrice: 1, catalogItemId: 'cat-1' },
        { id: '8c1f6c8e-0000-4000-8000-000000000001', type: 'PART', itemNo: 'B', description: 'b', qty: 1, unitPrice: 1, catalogItemId: 'cat-2' },
        { id: 'li-task-2', type: 'PART', itemNo: 'C', description: 'c', qty: 1, unitPrice: 1 },
      ])
      expect(payload[0].catalogItemId).toBe('cat-1')
      expect(payload[1].catalogItemId).toBeUndefined()
      expect(payload[2].catalogItemId).toBeUndefined()
    })

    it('buildApiLineItemsPayload serializes items with null coalescing', () => {
      const input: TaskLineItemInput[] = [
        {
          id: 'id-1',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Oil',
          qty: 4,
          unitPrice: 10,
        },
      ]

      const apiPayload = buildApiLineItemsPayload(input)
      expect(apiPayload).toEqual([
        {
          id: 'id-1',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Oil',
          qty: 4,
          unitPrice: 10,
          laborOperationId: undefined,
          standardAw: null,
          actualHours: null,
          internalCostRate: null,
        },
      ])
    })

    it('buildApiLineItemsPayload omits client temp ids', () => {
      const input: TaskLineItemInput[] = [
        {
          id: 'tmp-task-1-0',
          type: 'LABOR',
          itemNo: 'GEN-001',
          description: 'General labor',
          qty: 1,
          unitPrice: 50,
        },
        {
          id: 'li-task-1-1',
          type: 'PART',
          itemNo: 'P-2',
          description: 'New part',
          qty: 1,
          unitPrice: 20,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440000',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Existing part',
          qty: 2,
          unitPrice: 15,
        },
      ]

      const apiPayload = buildApiLineItemsPayload(input)
      expect(apiPayload[0].id).toBeUndefined()
      expect(apiPayload[1].id).toBeUndefined()
      expect(apiPayload[2].id).toBe('550e8400-e29b-41d4-a716-446655440000')
    })
  })

  describe('hook behavior', () => {
    const mockTasks: WorkshopTask[] = [
      {
        id: 'task-1',
        title: 'Task 1',
        status: 'IN_PROGRESS',
        done: false,
        lineItemsVersion: 1,
        lineItems: [
          {
            id: 'item-1',
            type: 'PART',
            itemNo: 'P-1',
            description: 'Old Item',
            qty: 1,
            unitPrice: 10,
          },
        ],
      },
    ]

    it('updates overrides optimistically and mutates API', async () => {
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      const newItems: TaskLineItemInput[] = [
        {
          id: 'item-1',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Updated Item',
          qty: 2,
          unitPrice: 15,
        },
      ]

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', newItems)
      })

      expect(mockMutateAsync).toHaveBeenCalledWith({
        orderId: 'order-1',
        taskId: 'task-1',
        expectedLineItemsVersion: 1,
        items: expect.arrayContaining([
          expect.objectContaining({
            id: 'item-1',
            description: 'Updated Item',
            qty: 2,
          }),
        ]),
      })
      // Overrides are cleared after successful sync
      expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
    })

    it('sends incremented expectedLineItemsVersion on a follow-up save', async () => {
      mockMutateAsync
        .mockResolvedValueOnce(createUpdatedOrder(2))
        .mockResolvedValueOnce(createUpdatedOrder(3))

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      const firstItems: TaskLineItemInput[] = [
        {
          id: 'item-1',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Updated Item',
          qty: 2,
          unitPrice: 15,
        },
      ]
      const secondItems: TaskLineItemInput[] = [
        ...firstItems,
        {
          type: 'LABOR',
          itemNo: 'GEN-001',
          description: 'General labor',
          qty: 1,
          unitPrice: 50,
        },
      ]

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', firstItems)
        await result.current.handleTaskLineItemsChange('task-1', secondItems)
      })

      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ expectedLineItemsVersion: 1 }),
      )
      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ expectedLineItemsVersion: 2 }),
      )
    })

    it('serializes overlapping saves so the latest items persist without a 409', async () => {
      const tasksAtVersionZero: WorkshopTask[] = [
        {
          id: 'task-1',
          title: 'Task 1',
          status: 'IN_PROGRESS',
          done: false,
          lineItemsVersion: 0,
          lineItems: [],
        },
      ]

      let resolveFirstSave: (order: WorkshopOrder) => void = () => undefined
      const firstSaveDeferred = new Promise<WorkshopOrder>((resolve) => {
        resolveFirstSave = resolve
      })
      mockMutateAsync
        .mockImplementationOnce(() => firstSaveDeferred)
        .mockResolvedValueOnce(createUpdatedOrder(2))

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => tasksAtVersionZero,
        }),
      )

      const laborItem: TaskLineItemInput = {
        type: 'LABOR',
        itemNo: 'GEN-001',
        description: 'General labor',
        qty: 1,
        unitPrice: 50,
      }
      const laborAndPartItems: TaskLineItemInput[] = [
        laborItem,
        {
          type: 'PART',
          itemNo: 'P-2',
          description: 'Oil filter',
          qty: 1,
          unitPrice: 20,
        },
      ]

      await act(async () => {
        const firstSave = result.current.handleTaskLineItemsChange(
          'task-1',
          [laborItem],
        )
        const secondSave = result.current.handleTaskLineItemsChange(
          'task-1',
          laborAndPartItems,
        )
        resolveFirstSave(createUpdatedOrder(1))
        await Promise.all([firstSave, secondSave])
      })

      expect(mockMutateAsync).toHaveBeenCalledTimes(2)
      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ expectedLineItemsVersion: 0 }),
      )
      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          expectedLineItemsVersion: 1,
          items: expect.arrayContaining([
            expect.objectContaining({ itemNo: 'GEN-001' }),
            expect.objectContaining({ itemNo: 'P-2' }),
          ]),
        }),
      )
      expect(toast.error).not.toHaveBeenCalled()
      expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
    })

    it('defaults expectedLineItemsVersion to 0 when task has no version', async () => {
      const tasksWithoutVersion = [
        {
          id: 'task-1',
          title: 'Task 1',
          status: 'IN_PROGRESS' as const,
          done: false,
          lineItems: [],
        },
      ] as unknown as WorkshopTask[]

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => tasksWithoutVersion,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [
          {
            type: 'LABOR',
            itemNo: 'GEN-001',
            description: 'General labor',
            qty: 1,
            unitPrice: 50,
          },
        ])
      })

      expect(mockMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ expectedLineItemsVersion: 0 }),
      )
    })

    it('clears version ref on 409 so retry uses refreshed task version', async () => {
      let currentTasks: WorkshopTask[] = [
        {
          id: 'task-1',
          title: 'Task 1',
          status: 'IN_PROGRESS',
          done: false,
          lineItemsVersion: 1,
          lineItems: [
            {
              id: 'item-1',
              type: 'PART',
              itemNo: 'P-1',
              description: 'Old Item',
              qty: 1,
              unitPrice: 10,
            },
          ],
        },
      ]

      const conflictError = Object.assign(new Error('Line items version conflict'), {
        status: 409,
        data: { code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT' },
      })
      const retryItems: TaskLineItemInput[] = [
        {
          id: 'item-1',
          type: 'PART',
          itemNo: 'P-1',
          description: 'Retry Item',
          qty: 2,
          unitPrice: 12,
        },
      ]

      mockMutateAsync
        .mockResolvedValueOnce(createUpdatedOrder(2))
        .mockRejectedValueOnce(conflictError)
        .mockResolvedValueOnce(createUpdatedOrder(4))

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => currentTasks,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', retryItems)
      })

      // Not refetched yet, so this save still sends the version of the last one and runs into the conflict.
      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', retryItems)
      })

      currentTasks = [
        {
          ...currentTasks[0],
          lineItemsVersion: 3,
        },
      ]

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', retryItems)
      })

      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ expectedLineItemsVersion: 1 }),
      )
      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ expectedLineItemsVersion: 2 }),
      )
      expect(mockMutateAsync).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ expectedLineItemsVersion: 3 }),
      )
    })

    it('clears overrides, invalidates order, and shows toast on 409 conflict', async () => {
      const conflictError = Object.assign(new Error('Line items version conflict'), {
        status: 409,
        data: { code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT' },
      })
      mockMutateAsync.mockRejectedValueOnce(conflictError)

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [
          {
            id: 'item-1',
            type: 'PART',
            itemNo: 'P-1',
            description: 'Stale update',
            qty: 3,
            unitPrice: 12,
          },
        ])
      })

      expect(toast.error).toHaveBeenCalledWith(taskLineItemsToast.conflictStale)
      expect(mockInvalidateQueries).toHaveBeenCalledWith({
        queryKey: ['workshop', 'order', 'order-1'],
      })
      expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
    })

    it('keeps the typed price of a refused save for the choice (AUT-4067)', async () => {
      mockMutateAsync.mockRejectedValueOnce(
        Object.assign(new Error('conflict'), { status: 409, data: { code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT' } }),
      )
      const { result } = renderHook(() => ({
        lines: useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => mockTasks }),
        conflicts: useTaskLineConflicts('task-1'),
      }))
      const first = mockTasks[0].lineItems![0]

      await act(async () => {
        await result.current.lines.handleTaskLineItemsChange('task-1', [{ ...first, unitPrice: 120 }])
      })

      expect(result.current.conflicts).toEqual([{ lineId: first.id, field: 'unitPrice', mine: 120 }])
      act(() => result.current.lines.clearTaskLineItemOverrides('task-1'))
      expect(result.current.conflicts).toEqual([])
    })

    const versionConflict = () =>
      Object.assign(new Error('conflict'), { status: 409, data: { code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT' } })
    const renderWithConflicts = () =>
      renderHook(() => ({
        lines: useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => mockTasks }),
        conflicts: useTaskLineConflicts('task-1'),
      }))

    it('keeps everything typed while the refused save was running, latest value first (AUT-4067)', async () => {
      let refuse!: () => void
      mockMutateAsync.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = () => reject(versionConflict()))))
      const { result } = renderWithConflicts()
      const first = mockTasks[0].lineItems![0]

      await act(async () => {
        const saves = [
          result.current.lines.handleTaskLineItemsChange('task-1', [{ ...first, unitPrice: 120 }]),
          result.current.lines.handleTaskLineItemsChange('task-1', [{ ...first, unitPrice: 130 }]),
          result.current.lines.handleTaskLineItemsChange('task-1', [{ ...first, unitPrice: 130, qty: 7 }]),
        ]
        await Promise.resolve()
        refuse()
        await Promise.all(saves)
      })

      expect(mockMutateAsync).toHaveBeenCalledTimes(1)
      expect(result.current.conflicts).toEqual([
        { lineId: first.id, field: 'unitPrice', mine: 130 },
        { lineId: first.id, field: 'qty', mine: 7 },
      ])
    })

    it('records no typed value for an added quantity that is refused (AUT-4067)', async () => {
      mockMutateAsync.mockRejectedValueOnce(versionConflict())
      const { result } = renderWithConflicts()

      let saved: boolean | undefined
      await act(async () => {
        saved = await result.current.lines.updateTaskLineItems('task-1', (lines) =>
          (lines as TaskLineItemInput[]).map((item) => ({ ...item, qty: item.qty + 1 })),
        )
      })

      expect(saved).toBe(false)
      expect(result.current.conflicts).toEqual([])
    })

    it('does not call a 409 without the version code a change by another person (AUT-4067)', async () => {
      mockMutateAsync.mockRejectedValueOnce(Object.assign(new Error('Refused'), { status: 409, data: { code: 'HTTP_409' } }))
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => mockTasks }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })

      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(toast.error).not.toHaveBeenCalledWith(taskLineItemsToast.conflictStale)
    })

    it('reloads the order after "not found", so a deleted task disappears (AUT-4067)', async () => {
      mockMutateAsync.mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404, data: { code: 'HTTP_404' } }))
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => mockTasks }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })

      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['workshop', 'order', 'order-1'] })
      expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
    })

    it('shows the domain error instead of conflictStale when 409 has a specific domain code (AUT-3125)', async () => {
      const domainError = Object.assign(new Error('Parts were issued'), {
        status: 409,
        data: { code: 'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE' },
      })
      mockMutateAsync.mockRejectedValueOnce(domainError)

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })

      expect(toast.error).not.toHaveBeenCalledWith(taskLineItemsToast.conflictStale)
      expect(toast.error).toHaveBeenCalledWith(
        'Es sind Teile entnommen. Menge an der Position senken und zurückbuchen. Zum Entfernen die Aufgabe öffnen und die Entnahme zurücknehmen.',
      )
      expect(result.current.taskLineItemOverrides['task-1']).toEqual(mockTasks[0].lineItems)
    })

    describe('reduceIssuedQuantity (AUT-4827)', () => {
      const input = { lineItemId: 'item-1', quantity: 4, issuedQuantity: 6, returnLocationId: 'bin-1' }
      const orderQuery = { queryKey: ['workshop', 'order', 'order-1'] }
      const renderLines = () =>
        renderHook(() =>
          useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => mockTasks }),
        )

      it('waits for the edits that are still being saved', async () => {
        let finishSave!: () => void
        mockMutateAsync.mockImplementationOnce(
          () => new Promise((resolve) => (finishSave = () => resolve(createUpdatedOrder(2)))),
        )
        mockReduceIssued.mockResolvedValueOnce({})
        const { result } = renderLines()

        await act(async () => {
          const save = result.current.handleTaskLineItemsChange('task-1', [])
          const reduce = result.current.reduceIssuedQuantity('task-1', input)
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(mockReduceIssued).not.toHaveBeenCalled()
          finishSave()
          await Promise.all([save, reduce])
        })

        expect(mockReduceIssued).toHaveBeenCalledExactlyOnceWith({ orderId: 'order-1', taskId: 'task-1', ...input })
      })

      it('drops the lines an earlier refused save has pinned and reloads the order', async () => {
        mockMutateAsync.mockRejectedValueOnce(Object.assign(new Error('refused'), { status: 422 }))
        mockReduceIssued.mockResolvedValueOnce({})
        const { result } = renderLines()
        await act(async () => {
          await result.current.handleTaskLineItemsChange('task-1', [])
        })
        expect(result.current.taskLineItemOverrides['task-1']).toEqual(mockTasks[0].lineItems)

        await act(async () => {
          await result.current.reduceIssuedQuantity('task-1', input)
        })

        expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
        expect(mockInvalidateQueries).toHaveBeenCalledWith(orderQuery)
      })

      it('passes a refusal on after reloading the order', async () => {
        mockReduceIssued.mockRejectedValueOnce(new Error('changed'))
        const { result } = renderLines()

        await act(async () => {
          await expect(result.current.reduceIssuedQuantity('task-1', input)).rejects.toThrow('changed')
        })

        expect(mockInvalidateQueries).toHaveBeenCalledWith(orderQuery)
      })
    })

    it('uses the refetched version when it moved past the one of the last save (AUT-3125)', async () => {
      mockMutateAsync.mockResolvedValueOnce(createUpdatedOrder(2)).mockResolvedValueOnce(createUpdatedOrder(4))
      let serverVersion = 1

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => [{ ...mockTasks[0], lineItemsVersion: serverVersion }],
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })
      serverVersion = 3
      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })

      expect(mockMutateAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedLineItemsVersion: 3 }),
      )
    })

    it.each([
      { name: 'after an earlier success', savesFirst: true, sent: 2 },
      { name: 'on the very first save', savesFirst: false, sent: 1 },
    ])('keeps the version of the pinned lines after a refused save $name (AUT-3125)', async ({ savesFirst, sent }) => {
      if (savesFirst) mockMutateAsync.mockResolvedValueOnce(createUpdatedOrder(2))
      mockMutateAsync.mockRejectedValueOnce(Object.assign(new Error('refused'), { status: 422 }))
      let serverVersion = 1

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => [{ ...mockTasks[0], lineItemsVersion: serverVersion }],
        }),
      )
      const save = () => act(() => result.current.handleTaskLineItemsChange('task-1', []))

      if (savesFirst) await save()
      await save()
      // Someone else adds a line; the refetch raises the version while the old lines stay pinned.
      serverVersion = 3
      await save()

      expect(mockMutateAsync).toHaveBeenLastCalledWith(expect.objectContaining({ expectedLineItemsVersion: sent }))
    })

    it('forwards returnLocationId when removing a staged line in one step (AUT-3125)', async () => {
      mockMutateAsync.mockResolvedValueOnce({ id: 'order-1', tasks: [{ id: 'task-1', lineItemsVersion: 2 }] })

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [], { returnLocationId: 'bin-1' })
      })

      expect(mockMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'order-1',
          taskId: 'task-1',
          returnLocationId: 'bin-1',
          items: [],
        }),
      )
    })

    it('puts a refused order total (422) at the field and keeps the saved lines in the totals (AUT-2495)', async () => {
      const tooLarge = Object.assign(new Error('Total too large'), {
        status: 422,
        data: { code: 'ESTIMATE_TOTAL_TOO_LARGE' },
      })
      mockMutateAsync.mockRejectedValueOnce(tooLarge)

      const { result } = renderHook(() => ({
        lines: useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
        error: useTaskLineItemError('task-1'),
      }))
      const saved = mockTasks[0].lineItems ?? []
      const typed: TaskLineItemInput[] = saved.map((line, index) =>
        index === 0 ? { ...line, unitPrice: 9_999_999.99 } : line,
      )

      await act(async () => {
        await result.current.lines.handleTaskLineItemsChange('task-1', typed)
      })

      // The reason names the limit, and the refused value is kept for the field.
      expect(result.current.error).toMatch(/9[.,]999[.,]999[.,]99/)
      expect(getRefusedLineValue('task-1', saved[0].id, 'unitPrice')).toBe(9_999_999.99)
      expect(result.current.lines.taskLineItemOverrides['task-1']).toEqual(mockTasks[0].lineItems ?? [])
    })

    it('rolls back overrides and shows toast on mutation failure', async () => {
      mockMutateAsync.mockRejectedValueOnce(new Error('Network error'))

      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      const newItems: TaskLineItemInput[] = [
        {
          type: 'PART',
          itemNo: 'P-2',
          description: 'Failing Item',
          qty: 1,
          unitPrice: 25,
        },
      ]

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', newItems)
      })

      expect(toast.error).toHaveBeenCalledWith(taskLineItemsToast.updateFailed)
      // Rolled back to previous items
      expect(result.current.taskLineItemOverrides['task-1']).toEqual(
        mockTasks[0].lineItems,
      )
    })

    it('does not mutate when order is locked', async () => {
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: true,
          getTasks: () => mockTasks,
        }),
      )

      await act(async () => {
        await result.current.handleTaskLineItemsChange('task-1', [])
      })

      expect(mockMutateAsync).not.toHaveBeenCalled()
    })

    it('clearTaskLineItemOverrides removes overrides for a task', () => {
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({
          orderId: 'order-1',
          isLocked: false,
          getTasks: () => mockTasks,
        }),
      )

      act(() => {
        result.current.clearTaskLineItemOverrides('task-1')
      })

      expect(result.current.taskLineItemOverrides['task-1']).toBeUndefined()
    })
  })

  describe('standard fee lines in overlapping saves (AUT-4070)', () => {
    const oil = (qty: number) => ({
      id: 'oil-1', type: 'PART' as const, itemNo: 'OIL', description: 'Oil', qty, unitPrice: 12,
    })
    const fee = (qty: number, auto = true) => ({
      id: 'fee-1', type: 'FEE' as const, itemNo: 'GEB', description: 'Disposal', qty, unitPrice: 0.8,
      standardFeeId: 'sf-1', standardFeeAuto: auto,
    })
    const filter = { type: 'PART' as const, itemNo: 'P-2', description: 'Oil filter', qty: 1, unitPrice: 20 }

    const orderWith = (version: number, lineItems: object[]) =>
      ({ id: 'order-1', tasks: [{ id: 'task-1', lineItemsVersion: version, lineItems }] }) as unknown as WorkshopOrder

    /** Makes a second edit while the first save runs and returns the lines the second save sends. */
    async function secondSaveItems(
      start: object[],
      first: TaskLineItemInput[],
      firstAnswer: object[],
      second: TaskLineItemInput[],
    ) {
      let answer: (order: WorkshopOrder) => void = () => undefined
      mockMutateAsync
        .mockImplementationOnce(() => new Promise<WorkshopOrder>((resolve) => { answer = resolve }))
        .mockResolvedValueOnce(orderWith(2, []))
      const tasks = [{ id: 'task-1', lineItemsVersion: 0, lineItems: start }] as unknown as WorkshopTask[]
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => tasks }),
      )

      let saves: Promise<unknown>[] = []
      await act(async () => {
        saves = [result.current.handleTaskLineItemsChange('task-1', first)]
      })
      await act(async () => {
        saves.push(result.current.handleTaskLineItemsChange('task-1', second))
      })
      await act(async () => {
        answer(orderWith(1, firstAnswer))
        await Promise.all(saves)
      })
      return mockMutateAsync.mock.calls[1]![0].items as Array<{ id?: string; itemNo: string; qty: number }>
    }

    it('keeps the fee the first save added when a line is added meanwhile', async () => {
      const added = { ...oil(4), id: undefined }
      const sent = await secondSaveItems([], [added], [oil(4), fee(4)], [added, filter])

      expect(sent).toContainEqual(expect.objectContaining({ id: 'fee-1', qty: 4 }))
    })

    it('takes over the new fee quantity instead of sending the old one', async () => {
      const sent = await secondSaveItems(
        [oil(4), fee(4)],
        [oil(5), fee(4)],
        [oil(5), fee(5)],
        [oil(5), fee(4), filter],
      )

      expect(sent.map((line) => [line.itemNo, line.qty])).toEqual([['OIL', 5], ['GEB', 5], ['P-2', 1]])
    })

    it('drops the fee the server removed with its trigger', async () => {
      const sent = await secondSaveItems([oil(4), fee(4)], [fee(4)], [], [fee(4), filter])

      expect(sent.map((line) => line.itemNo)).toEqual(['P-2'])
    })

    it.each([
      ['percent', { lineDiscountPercent: 10 }],
      ['EUR', { lineDiscountAmount: 0.5 }],
    ])('keeps a %s discount entered on a fee while a save runs', async (_, discount) => {
      const sent = await secondSaveItems(
        [oil(4), fee(4)],
        [oil(5), fee(4)],
        [oil(5), fee(5)],
        [oil(5), { ...fee(4), ...discount }],
      )

      expect(sent).toContainEqual(expect.objectContaining({ id: 'fee-1', ...discount }))
    })

    it('takes over the saved fee when a stored 0 % is only cleared', async () => {
      const sent = await secondSaveItems(
        [oil(4), { ...fee(4), lineDiscountPercent: 0 }],
        [oil(5), fee(4)],
        [oil(5), fee(5)],
        [oil(5), fee(4)],
      )

      expect(sent).toContainEqual(expect.objectContaining({ id: 'fee-1', qty: 5 }))
    })

    it('keeps a fee quantity and a removal made by hand', async () => {
      const changed = await secondSaveItems([oil(4), fee(4)], [oil(5), fee(4)], [oil(5), fee(5)], [oil(5), fee(9)])
      expect(changed).toContainEqual(expect.objectContaining({ id: 'fee-1', qty: 9 }))

      mockMutateAsync.mockClear()
      const removed = await secondSaveItems([oil(4), fee(4)], [oil(5), fee(4)], [oil(5), fee(5)], [oil(5)])
      expect(removed.map((line) => line.itemNo)).toEqual(['OIL'])
    })
  })

  describe('payer of a line in overlapping saves (AUT-4062)', () => {
    const saved = { id: 'line-1', type: 'PART', itemNo: 'OIL', description: 'Oil', qty: 1, unitPrice: 100 }
    const half = { costBearer: 'GOODWILL' as const, customerSharePct: 50, bearerEdited: true }

    /** Sets the payer, then raises the quantity as the editor does, while the first save still runs. */
    async function quantityAfterPayer(line: object, firstSaveFails: boolean) {
      let answer: () => void = () => undefined
      mockMutateAsync
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              answer = () => (firstSaveFails ? reject(new Error('offline')) : resolve(createUpdatedOrder(1)))
            }),
        )
        .mockResolvedValueOnce(createUpdatedOrder(2))
      const tasks = [{ id: 'task-1', lineItemsVersion: 0, lineItems: [] }] as unknown as WorkshopTask[]
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => tasks }),
      )

      let saves: Promise<unknown>[] = []
      await act(async () => {
        saves = [result.current.handleTaskLineItemsChange('task-1', [{ ...line, ...half } as TaskLineItemInput])]
      })
      await act(async () => {
        saves.push(
          result.current.updateTaskLineItems('task-1', (lineItems) =>
            toTaskLineItems({ id: 'task-1', lineItems }).map((row) => ({ ...row, qty: 2 })),
          ),
        )
      })
      await act(async () => {
        answer()
        await Promise.all(saves)
      })
      return mockMutateAsync.mock.calls[1]![0].items[0]
    }

    it.each([false, true])('sends payer and share again for a saved line (first save fails: %s)', async (fails) => {
      const sent = await quantityAfterPayer(saved, fails)

      expect(sent).toMatchObject({ id: 'line-1', qty: 2, costBearer: 'GOODWILL', customerSharePct: 50 })
    })

    it('sends payer and share for a new line that has no id yet', async () => {
      const sent = await quantityAfterPayer({ ...saved, id: 'li-task-1-1' }, false)

      expect(sent).not.toHaveProperty('id')
      expect(sent).toMatchObject({ qty: 2, costBearer: 'GOODWILL', customerSharePct: 50 })
    })
  })

  describe('prices in overlapping saves (AUT-4062)', () => {
    const line = { id: 'line-1', type: 'LABOR' as const, itemNo: 'LAB', description: 'Pads', qty: 2, unitPrice: 60 }
    const payer = (costBearer: 'WARRANTY' | 'CUSTOMER') => ({ ...line, costBearer, bearerEdited: true })
    const answered = (version: number, saved: object) =>
      ({ id: 'order-1', tasks: [{ id: 'task-1', lineItemsVersion: version, lineItems: [saved] }] }) as unknown as WorkshopOrder

    type Edit = (rows: ReturnType<typeof toTaskLineItems>) => TaskLineItemInput[]
    const change =
      (patch: Partial<TaskLineItemInput>): Edit =>
      (rows) =>
        rows.map((row) => ({ ...row, ...patch }))

    /**
     * Makes the edits one after the other while the first save is still running. Each save is answered with the
     * repriced line of `answers`, or fails for null. Returns the line each save sent.
     */
    async function overlapping(edits: Edit[], answers: Array<object | null>) {
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => { release = resolve })
      answers.forEach((saved, index) => {
        mockMutateAsync.mockImplementationOnce(async () => {
          await gate
          if (!saved) throw new Error('offline')
          return answered(index + 1, saved)
        })
      })
      const tasks = [{ id: 'task-1', lineItemsVersion: 0, lineItems: [line] }] as unknown as WorkshopTask[]
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => tasks }),
      )

      const saves: Promise<unknown>[] = []
      for (const edit of edits) {
        await act(async () => {
          saves.push(
            result.current.updateTaskLineItems('task-1', (lineItems) => edit(toTaskLineItems({ id: 'task-1', lineItems }))),
          )
        })
      }
      await act(async () => {
        release()
        await Promise.all(saves)
      })
      return mockMutateAsync.mock.calls.map((call) => call[0].items[0])
    }

    const repriced = { ...line, unitPrice: 70, lineDiscountPercent: 5 }

    it('sends the price the running save gave the line, not the former one', async () => {
      const sent = await overlapping(
        [() => [payer('WARRANTY')], () => [payer('CUSTOMER')]],
        [repriced, line],
      )

      expect(sent[1]).toMatchObject({ unitPrice: 70, lineDiscountPercent: 5, costBearer: 'CUSTOMER' })
    })

    it('takes the new price for a quantity change too', async () => {
      const sent = await overlapping([() => [payer('WARRANTY')], change({ qty: 3 })], [repriced, repriced])

      expect(sent[1]).toMatchObject({ qty: 3, unitPrice: 70 })
    })

    it('keeps a price typed during the save', async () => {
      const sent = await overlapping([() => [payer('WARRANTY')], change({ unitPrice: 90 })], [repriced, repriced])

      expect(sent[1]).toMatchObject({ unitPrice: 90 })
    })

    it('sends the new price with a discount entered during the save', async () => {
      const sent = await overlapping(
        [() => [payer('WARRANTY')], change({ lineDiscountPercent: 10 })],
        [repriced, repriced],
      )

      expect(sent[1]).toMatchObject({ unitPrice: 70, lineDiscountPercent: 10 })
    })

    it('keeps a discount whose own save failed, with the new price', async () => {
      const sent = await overlapping(
        [() => [payer('WARRANTY')], change({ lineDiscountPercent: 10 }), change({ qty: 3 })],
        [repriced, null, repriced],
      )

      expect(sent[2]).toMatchObject({ qty: 3, unitPrice: 70, lineDiscountPercent: 10 })
    })

    it('takes the new discount with a price typed during the save', async () => {
      const sent = await overlapping([() => [payer('WARRANTY')], change({ unitPrice: 90 })], [repriced, repriced])

      expect(sent[1]).toMatchObject({ unitPrice: 90, lineDiscountPercent: 5 })
    })

    it('keeps a typed price whose own save failed', async () => {
      const sent = await overlapping(
        [() => [payer('WARRANTY')], change({ unitPrice: 90 }), change({ qty: 3 })],
        [repriced, null, repriced],
      )

      expect(sent[2]).toMatchObject({ qty: 3, unitPrice: 90 })
    })
  })

  describe('new lines in overlapping saves (AUT-4068)', () => {
    const KEYS = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`)
    const part = (n: number) => ({
      id: `li-${KEYS[n - 1]}`, type: 'PART' as const, itemNo: `P-${n}`, description: `Part ${n}`, qty: 1, unitPrice: 10,
    })
    const stored = (n: number, patch: object = {}) => ({ ...part(n), id: KEYS[n - 1], ...patch })
    const core = (n: number) => ({
      id: 'core-1', type: 'FEE' as const, itemNo: `P-${n}`, description: 'Core', qty: 1, unitPrice: 30,
      lineKind: 'CORE_CHARGE', linkedLineId: KEYS[n - 1],
    })
    type Sent = Array<{ id?: string; clientKey?: string; itemNo: string; qty: number; unitPrice: number }>
    type Edit = (lines: TaskLineItemInput[]) => TaskLineItemInput[]
    const add =
      (n: number): Edit =>
      (lines) => [...lines, part(n)]

    /** Every save waits until it is answered; returns the hook and the lines each save sent. */
    function slowSaves(start: object[] = []) {
      const answers: Array<(lines: object[] | null) => void> = []
      mockMutateAsync.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            const version = answers.length + 1
            answers.push((lineItems) =>
              lineItems
                ? resolve({ id: 'order-1', tasks: [{ id: 'task-1', lineItemsVersion: version, lineItems }] })
                : reject(new Error('offline')),
            )
          }),
      )
      const tasks = [{ id: 'task-1', lineItemsVersion: 0, lineItems: start }] as unknown as WorkshopTask[]
      const { result } = renderHook(() =>
        useWorkshopTaskLineItems({ orderId: 'order-1', isLocked: false, getTasks: () => tasks }),
      )
      return {
        edit: (change: Edit) =>
          act(async () => {
            void result.current.updateTaskLineItems('task-1', (lines) => change(toTaskLineItems({ id: 'task-1', lineItems: lines })))
          }),
        answer: (lines: object[] | null) => act(async () => answers.shift()!(lines)),
        sent: (save: number) => mockMutateAsync.mock.calls[save]![0].items as Sent,
      }
    }

    const ids = (lines: Sent) => lines.map((line) => line.id ?? `new ${line.clientKey}`)

    it('updates the lines the running saves created, so three quick parts stay three lines', async () => {
      const { edit, answer, sent } = slowSaves()
      await edit(add(1))
      await edit(add(2))
      await edit(add(3))
      await answer([stored(1)])
      await answer([stored(1), stored(2)])

      expect(ids(sent(0))).toEqual([`new ${KEYS[0]}`])
      expect(ids(sent(1))).toEqual([KEYS[0], `new ${KEYS[1]}`])
      expect(ids(sent(2))).toEqual([KEYS[0], KEYS[1], `new ${KEYS[2]}`])
    })

    it('keeps a change made during the save and the price the server gave the new line', async () => {
      const { edit, answer, sent } = slowSaves()
      await edit(add(1))
      await edit((lines) => lines.map((line) => ({ ...line, qty: 4 })))
      await answer([stored(1, { unitPrice: 8, internalCostRate: 40 })])

      expect(sent(1)).toEqual([expect.objectContaining({ id: KEYS[0], qty: 4, unitPrice: 8, internalCostRate: 40 })])
    })

    it('sends a line again with the same key after its save failed', async () => {
      const { edit, answer, sent } = slowSaves()
      await edit(add(1))
      await edit(add(2))
      await answer(null)

      expect(ids(sent(1))).toEqual([`new ${KEYS[0]}`, `new ${KEYS[1]}`])
    })

    it('keeps the core line of a new part, also for an edit made after the first answer', async () => {
      const { edit, answer, sent } = slowSaves()
      await edit(add(1))
      await edit(add(2))
      await answer([stored(1), core(1)])
      await edit(add(3))
      await answer([stored(1), core(1), stored(2)])

      expect(ids(sent(1))).toEqual([KEYS[0], `new ${KEYS[1]}`, 'core-1'])
      expect(ids(sent(2))).toEqual([KEYS[0], KEYS[1], `new ${KEYS[2]}`, 'core-1'])
    })

    const fee = {
      id: 'fee-1', type: 'FEE' as const, itemNo: 'GEB', description: 'Disposal', qty: 1, unitPrice: 1,
      standardFeeId: 'sf-1', standardFeeAuto: true,
    }

    it.each([
      { name: 'a core line, edit before the first answer', line: core(1), editAfterAnswer: false },
      { name: 'a core line, edit after the first answer', line: core(1), editAfterAnswer: true },
      { name: 'an automatic fee, edit before the first answer', line: fee, editAfterAnswer: false },
      { name: 'an automatic fee, edit after the first answer', line: fee, editAfterAnswer: true },
    ])('keeps a stored line removed when the save of the removal fails: $name', async ({ line, editAfterAnswer }) => {
      const { edit, answer, sent } = slowSaves([stored(1), line])
      const setQty =
        (qty: number): Edit =>
        (lines) => lines.map((row) => (row.id === KEYS[0] ? { ...row, qty } : row))

      await edit(setQty(2))
      await edit((lines) => lines.filter((row) => row.id !== line.id))
      if (editAfterAnswer) await answer([stored(1, { qty: 2 }), line])
      await edit(setQty(3))
      if (!editAfterAnswer) await answer([stored(1, { qty: 2 }), line])
      await answer(null)

      expect(ids(sent(2))).toEqual([KEYS[0]])
    })

    it.each([
      { name: 'quantity, edit before the first answer', patch: { qty: 9 }, editAfterAnswer: false, expected: { qty: 9, unitPrice: 1 } },
      { name: 'quantity, edit after the first answer', patch: { qty: 9 }, editAfterAnswer: true, expected: { qty: 9, unitPrice: 1 } },
      { name: 'price, edit before the first answer', patch: { unitPrice: 3 }, editAfterAnswer: false, expected: { qty: 5, unitPrice: 3 } },
      { name: 'price, edit after the first answer', patch: { unitPrice: 3 }, editAfterAnswer: true, expected: { qty: 5, unitPrice: 3 } },
      { name: 'discount, edit after the first answer', patch: { lineDiscountPercent: 10 }, editAfterAnswer: true, expected: { qty: 5, lineDiscountPercent: 10 } },
    ])('keeps a changed fee value when the save of the change fails: $name', async ({ patch, editAfterAnswer, expected }) => {
      const start = { ...fee, qty: 4 }
      const { edit, answer, sent } = slowSaves([stored(1), start])
      const set =
        (id: string, values: object): Edit =>
        (lines) => lines.map((row) => (row.id === id ? { ...row, ...values } : row))
      const firstAnswer = [stored(1, { qty: 5 }), { ...start, qty: 5 }]

      await edit(set(KEYS[0], { qty: 5 }))
      await edit(set(fee.id, patch))
      if (editAfterAnswer) await answer(firstAnswer)
      await edit(set(KEYS[0], { qty: 6 }))
      if (!editAfterAnswer) await answer(firstAnswer)
      await answer(null)

      expect(sent(2)[1]).toMatchObject({ id: fee.id, ...expected })
    })

    it('keeps a fee quantity set back during the saves, also when that save fails', async () => {
      const { edit, answer, sent } = slowSaves([fee])
      const setQty =
        (qty: number): Edit =>
        (lines) => lines.map((row) => ({ ...row, qty }))

      await edit(setQty(9))
      await edit(setQty(1))
      await edit(setQty(1))
      await answer([{ ...fee, qty: 9 }])
      await answer(null)

      expect(sent(2)).toEqual([expect.objectContaining({ id: fee.id, qty: 1 })])
    })

    it('removes a part taken off during the save together with its core line', async () => {
      const { edit, answer, sent } = slowSaves()
      await edit(add(1))
      await edit(() => [])
      await answer([stored(1), core(1)])

      expect(sent(1)).toEqual([])
    })
  })
})
