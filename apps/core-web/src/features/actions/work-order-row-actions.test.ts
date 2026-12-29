import { describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'

import {
  isWorkshopCheckInOpenStatus,
  isWorkshopTechAssignableStatus,
} from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  filterEntityActions,
  isValidEntityActionId,
  resolveEntityActionChildren,
} from './entity-action'
import {
  createWorkshopOrderRowActions,
  runAssignWorkshopOrderMechanic,
  runRescheduleWorkshopOrder,
  runGenerateWorkshopJobCardPdf,
  runUpdateWorkshopOrderTaskStatus,
  type WorkshopOrderListRow,
  type WorkshopOrderRowActionContext,
} from './work-order-row-actions'

import deWorkshop from '../../../../../locales/de/workshop.json'

const t = ((key: string) => key) as import('i18next').TFunction<'workshop'>
const germanFileNameT = ((key: string, values?: { orderNo?: string }) =>
  key === 'orderDetail.toast.jobCardFileName'
    ? deWorkshop.orderDetail.toast.jobCardFileName.replace('{{orderNo}}', values?.orderNo ?? '')
    : key) as import('i18next').TFunction<'workshop'>

describe('work order row actions', () => {
  const definitions = createWorkshopOrderRowActions(t)
  const row: WorkshopOrderListRow = {
    id: 'order-1',
    orderNo: 'WO-1',
    status: 'INTAKE' as const,
    customer: 'Ada Lovelace',
    vehicle: '2024 Audi A4',
    openedAt: '2026-01-01',
    mechanicId: null,
    tasks: [
      {
        id: 'task-1',
        title: 'Oil Change',
        lineItemsVersion: 0,
        status: 'IN_PROGRESS',
        done: false,
        lineItems: [],
      },
      {
        id: 'task-2',
        title: 'Brake Check',
        lineItemsVersion: 0,
        status: 'DONE',
        done: true,
        lineItems: [],
      },
    ],
  }

  it('hides task status from a role that cannot manage workshop tasks', () => {
    expect(filterEntityActions(definitions, accessForRole('TECH'), row).map((action) => action.id)).not.toContain(
      ENTITY_ACTION_IDS.workOrderTaskState,
    )
    expect(filterEntityActions(definitions, accessForRole('ADMIN'), row).map((action) => action.id)).toContain(
      ENTITY_ACTION_IDS.workOrderTaskState,
    )
  })

  it('exposes open, check-in, PDF, assignMechanic, and taskState actions for standard roles', () => {
    const actions = filterEntityActions(definitions, accessForRole('ADMIN'), row)
    expect(actions.map((action) => action.id)).toEqual([
      ENTITY_ACTION_IDS.workOrderOpen,
      ENTITY_ACTION_IDS.workOrderCheckIn,
      ENTITY_ACTION_IDS.workOrderJobCardPdf,
      'workOrder.recordTyreMeasurement',
      ENTITY_ACTION_IDS.workOrderAssignMechanic,
      ENTITY_ACTION_IDS.workOrderTaskState,
    ])
  })

  it('offers "Fahrzeug annehmen" only for planned orders and members who may create orders (AUT-2626)', () => {
    const scheduled: WorkshopOrderListRow = { ...row, status: 'SCHEDULED' as const }
    const ids = (access: ReturnType<typeof accessForRole>, record: WorkshopOrderListRow) =>
      filterEntityActions(definitions, access, record).map((action) => action.id)
    expect(ids(accessForRole('ADMIN'), scheduled)).toContain(ENTITY_ACTION_IDS.workOrderAccept)
    expect(ids(accessForRole('ADMIN'), scheduled)).not.toContain(ENTITY_ACTION_IDS.workOrderCheckIn)
    expect(ids(accessForRole('TECH'), scheduled)).not.toContain(ENTITY_ACTION_IDS.workOrderAccept)
    for (const status of ['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED'] as const) {
      expect(ids(accessForRole('ADMIN'), { ...row, status })).not.toContain(ENTITY_ACTION_IDS.workOrderAccept)
    }
  })

  it('disables check-in, assignMechanic, and taskState when the order is invoiced', () => {
    const invoiced: WorkshopOrderListRow = { ...row, status: 'INVOICED' }
    const actions = filterEntityActions(definitions, accessForRole('ADMIN'), invoiced)
    expect(actions.map((action) => action.id)).toEqual([
      ENTITY_ACTION_IDS.workOrderOpen,
      ENTITY_ACTION_IDS.workOrderJobCardPdf,
      'workOrder.recordTyreMeasurement',
    ])
    expect(isWorkshopCheckInOpenStatus(invoiced.status)).toBe(false)
    expect(isWorkshopTechAssignableStatus(invoiced.status)).toBe(false)
  })

  it('disables assignMechanic when COMPLETED but keeps taskState enabled while tasks exist', () => {
    const completed: WorkshopOrderListRow = { ...row, status: 'COMPLETED' }
    const actions = filterEntityActions(definitions, accessForRole('ADMIN'), completed)
    expect(actions.map((action) => action.id)).toEqual([
      ENTITY_ACTION_IDS.workOrderOpen,
      ENTITY_ACTION_IDS.workOrderJobCardPdf,
      'workOrder.recordTyreMeasurement',
      ENTITY_ACTION_IDS.workOrderTaskState,
    ])
  })

  it.each(['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED'] as const)(
    'offers tyre measurement on %s orders and navigates to its dialog',
    (status) => {
      const record = { ...row, status }
      const action = filterEntityActions(definitions, accessForRole('TECH'), record).find(
        (definition) => definition.id === 'workOrder.recordTyreMeasurement',
      )
      expect(action).toBeDefined()
      const navigate = vi.fn()
      action?.run(record, { navigate, generatePdf: { mutateAsync: vi.fn() } as never, t })
      expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=recordTyreMeasurement')
    },
  )

  it.each(['ACCOUNTING', 'DEMO', null] as const)(
    'does not offer tyre measurement to %s',
    (role) => {
      expect(filterEntityActions(definitions, accessForRole(role), row).map((action) => action.id))
        .not.toContain('workOrder.recordTyreMeasurement')
    },
  )

  // Regression: Cmd+K and the row menu could start a second job card PDF while the first was still generating.
  it('does not start a second job card PDF while one is generating', async () => {
    const mutateAsync = vi.fn()
    await runGenerateWorkshopJobCardPdf(row, { generatePdf: { mutateAsync, isPending: true } as never, t })
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('navigates to the order detail when open runs', () => {
    const navigate = vi.fn()
    const open = definitions.find((action) => action.id === ENTITY_ACTION_IDS.workOrderOpen)
    open?.run(row, { navigate, generatePdf: { mutateAsync: vi.fn() } as never, t })
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1')
  })

  it('builds assignMechanic sub-menu children and calls assignMechanic on selection', async () => {
    const assignMechanic = vi.fn().mockResolvedValue(undefined)
    const context: WorkshopOrderRowActionContext = {
      navigate: vi.fn(),
      generatePdf: { mutateAsync: vi.fn() } as never,
      t,
      mechanics: [
        { id: 'mech-1', name: 'Alex Tech' },
        { id: 'mech-2', name: 'Sam Wrench' },
      ],
      assignMechanic,
    }
    const action = definitions.find(
      (item) => item.id === ENTITY_ACTION_IDS.workOrderAssignMechanic,
    )
    const children = resolveEntityActionChildren(action?.children, row, context) ?? []

    expect(children.map((child) => ({ id: child.id, label: child.label }))).toEqual([
      { id: 'workOrder.assignMechanic.mech1', label: 'Alex Tech' },
      { id: 'workOrder.assignMechanic.mech2', label: 'Sam Wrench' },
    ])
    for (const child of children) {
      expect(isValidEntityActionId(child.id)).toBe(true)
    }

    await children[0]?.run?.(row, context)
    expect(assignMechanic).toHaveBeenCalledWith('order-1', 'mech-1', null, row)

    const assignedRow: WorkshopOrderListRow = { ...row, mechanicId: 'mech-1' }
    const assignedChildren =
      resolveEntityActionChildren(action?.children, assignedRow, context) ?? []
    expect(assignedChildren.find((c) => c.id === 'workOrder.assignMechanic.mech1')?.isEnabled?.(assignedRow)).toBe(false)
    const unassignChild = assignedChildren.find(
      (c) => c.id === 'workOrder.assignMechanic.unassigned',
    )
    expect(unassignChild).toBeDefined()
    await unassignChild?.run?.(assignedRow, context)
    expect(assignMechanic).toHaveBeenCalledWith('order-1', null, 'mech-1')
  })

  it('builds two-step taskState sub-menu (pick task -> done / reopen) and updates task status', async () => {
    const updateTaskStatus = vi.fn().mockResolvedValue(undefined)
    const context: WorkshopOrderRowActionContext = {
      navigate: vi.fn(),
      generatePdf: { mutateAsync: vi.fn() } as never,
      t,
      updateTaskStatus,
    }
    const action = definitions.find(
      (item) => item.id === ENTITY_ACTION_IDS.workOrderTaskState,
    )
    const taskChildren = resolveEntityActionChildren(action?.children, row, context) ?? []
    expect(taskChildren.map((child) => ({ id: child.id, label: child.label }))).toEqual([
      { id: 'workOrder.taskState.task1', label: 'Oil Change' },
      { id: 'workOrder.taskState.task2', label: 'Brake Check' },
    ])

    const task1Leaves =
      resolveEntityActionChildren(taskChildren[0]?.children, row, context) ?? []
    expect(task1Leaves.map((leaf) => leaf.id)).toEqual([
      'workOrder.taskState.task1.NOT_STARTED',
      'workOrder.taskState.task1.IN_PROGRESS',
      'workOrder.taskState.task1.WAITING_PARTS',
      'workOrder.taskState.task1.WAITING_CUSTOMER',
      'workOrder.taskState.task1.PAUSED',
      'workOrder.taskState.task1.DONE',
    ])
    expect(task1Leaves.find((leaf) => leaf.id.endsWith('IN_PROGRESS'))?.isEnabled?.(row)).toBe(false)
    expect(task1Leaves.find((leaf) => leaf.id.endsWith('DONE'))?.isEnabled?.(row)).toBe(true)

    await task1Leaves.find((leaf) => leaf.id.endsWith('WAITING_PARTS'))?.run?.(row, context)
    expect(updateTaskStatus).toHaveBeenCalledWith('order-1', 'task-1', 'WAITING_PARTS', 'IN_PROGRESS')

    const task2Leaves =
      resolveEntityActionChildren(taskChildren[1]?.children, row, context) ?? []
    expect(task2Leaves.find((leaf) => leaf.id.endsWith('DONE'))?.isEnabled?.(row)).toBe(false)
    expect(task2Leaves.find((leaf) => leaf.id.endsWith('IN_PROGRESS'))?.isEnabled?.(row)).toBe(true)

    await task2Leaves.find((leaf) => leaf.id.endsWith('IN_PROGRESS'))?.run?.(row, context)
    expect(updateTaskStatus).toHaveBeenCalledWith('order-1', 'task-2', 'IN_PROGRESS', 'DONE')
  })

  it('offers reschedule only when the order can be moved, and runs the shared request', async () => {
    const reschedule = vi.fn().mockResolvedValue(undefined)
    const context: WorkshopOrderRowActionContext = {
      navigate: vi.fn(),
      generatePdf: { mutateAsync: vi.fn() } as never,
      t,
      reschedule,
    }
    const booked: WorkshopOrderListRow = {
      ...row,
      status: 'SCHEDULED',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-21T07:30:00.000Z',
    }
    expect(filterEntityActions(definitions, accessForRole('SALES'), booked).map((action) => action.id)).toContain(
      ENTITY_ACTION_IDS.workOrderReschedule,
    )
    expect(filterEntityActions(definitions, accessForRole('SALES'), row).map((action) => action.id)).not.toContain(
      ENTITY_ACTION_IDS.workOrderReschedule,
    )
    const action = definitions.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReschedule)
    const dates = (resolveEntityActionChildren(action?.children, booked, context) ?? []).filter((child) =>
      /\d{8}$/.test(child.id),
    )
    expect(dates.length).toBeGreaterThan(0)
    expect(dates.some((date) => date.id.endsWith('20260821'))).toBe(false)
    await dates[0]?.run?.(booked, context)
    expect(reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', bayId: 'bay-1', startIso: booked.scheduledStartAt }),
    )
  })

  it('offers extend and time editing for planned and running orders, and extends only the end (AUT-2073)', async () => {
    const reschedule = vi.fn().mockResolvedValue(undefined)
    const navigate = vi.fn()
    const context: WorkshopOrderRowActionContext = {
      navigate,
      generatePdf: { mutateAsync: vi.fn() } as never,
      t,
      reschedule,
    }
    const booked: WorkshopOrderListRow = {
      ...row,
      status: 'IN_PROGRESS',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-21T07:30:00.000Z',
    }
    const idsFor = (item: WorkshopOrderListRow) =>
      filterEntityActions(definitions, accessForRole('SALES'), item).map((action) => action.id)
    expect(idsFor(booked)).toContain(ENTITY_ACTION_IDS.workOrderReschedule)
    expect(idsFor({ ...booked, status: 'SCHEDULED' })).toContain(ENTITY_ACTION_IDS.workOrderReschedule)
    expect(idsFor({ ...booked, status: 'COMPLETED' })).not.toContain(ENTITY_ACTION_IDS.workOrderReschedule)
    expect(idsFor(row)).not.toContain(ENTITY_ACTION_IDS.workOrderReschedule)

    const action = definitions.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReschedule)
    const steps = resolveEntityActionChildren(action?.children, booked, context) ?? []
    const step = (suffix: string) => steps.find((item) => item.id.endsWith(`.${suffix}`))
    expect(steps.map((item) => item.id).sort()).toEqual(
      ['editTimes', 'plus30', 'plus60', 'plusDay'].map((suffix) => `${ENTITY_ACTION_IDS.workOrderReschedule}.${suffix}`),
    )
    await step('plusDay')?.run?.(booked, context)
    expect(reschedule).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'order-1', extendMinutes: 1440 }))
    const planned: WorkshopOrderListRow = { ...booked, status: 'SCHEDULED' }
    const plannedSteps = resolveEntityActionChildren(action?.children, planned, context) ?? []
    expect(plannedSteps.map((item) => item.id)).not.toContain(`${ENTITY_ACTION_IDS.workOrderReschedule}.plusDay`)
    await step('plus60')?.run?.(booked, context)
    expect(reschedule).toHaveBeenCalledWith({
      orderId: 'order-1',
      bayId: 'bay-1',
      startIso: '2026-08-21T06:00:00.000Z',
      endIso: '2026-08-21T07:30:00.000Z',
      extendMinutes: 60,
    })

    await step('editTimes')?.run?.(booked, context)
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/order-1?action=${ENTITY_ACTION_IDS.workOrderReschedule}.editTimes`)
  })

  it('AUT-4118: offers "Termin verschieben" for a planned order and opens the move dialog on the order page', async () => {
    const navigate = vi.fn()
    const context = { navigate, generatePdf: { isPending: false, mutateAsync: vi.fn() } as never, t, reschedule: vi.fn() }
    const planned: WorkshopOrderListRow = {
      ...row,
      status: 'SCHEDULED',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-21T07:30:00.000Z',
    }
    const action = definitions.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReschedule)
    const id = `${ENTITY_ACTION_IDS.workOrderReschedule}.move`
    const move = resolveEntityActionChildren(action?.children, planned, context)?.find((item) => item.id === id)

    await move?.run?.(planned, context)
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/order-1?action=${id}`)

    const running = resolveEntityActionChildren(action?.children, { ...planned, status: 'IN_PROGRESS' }, context)
    expect(running?.map((item) => item.id)).not.toContain(id)
  })

  it('sends the unchanged start and the later end when extending', async () => {
    const mutate = vi.fn().mockResolvedValue({})
    await runRescheduleWorkshopOrder(
      { orderId: 'order-1', bayId: 'bay-1', startIso: '2026-08-21T06:00:00.000Z', endIso: '2026-08-21T07:30:00.000Z', extendMinutes: 30 },
      mutate,
      t,
    )
    expect(mutate).toHaveBeenCalledWith({
      id: 'order-1',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-21T08:00:00.000Z',
    })
  })

  it('runs assignMechanic and updateTaskStatus helpers with error handling', async () => {
    const mutateAssign = vi.fn().mockResolvedValue({})
    await runAssignWorkshopOrderMechanic('order-1', 'mech-1', null, mutateAssign, t)
    expect(mutateAssign).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: 'mech-1', expectedMechanicId: null })

    mutateAssign.mockClear()
    await runAssignWorkshopOrderMechanic('order-1', null, 'mech-1', mutateAssign, t)
    expect(mutateAssign).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: null, expectedMechanicId: 'mech-1' })

    const mutateTask = vi.fn().mockResolvedValue({})
    await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'DONE', mutateTask, t)
    expect(mutateTask).toHaveBeenCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      status: 'DONE',
    })
  })

  // AUT-2023: an unapproved estimate hands over to the gate instead of an error toast, and the retry carries the reason.
  it('hands an unapproved-estimate refusal to the gate without an error toast', async () => {
    const { toast } = await import('sonner')
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-err')
    const refusal = {
      response: {
        status: 409,
        data: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED', estimateNumber: 'KV-2026-0004', estimateStatus: 'DRAFT' },
      },
    }
    const mutateTask = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce({})
    const onNotApproved = vi.fn()

    const first = await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'DONE', mutateTask, t, 'IN_PROGRESS', {
      onNotApproved,
    })
    expect(first).toBe(false)
    expect(onNotApproved).toHaveBeenCalledWith('KV-2026-0004')
    expect(errorSpy).not.toHaveBeenCalled()

    const second = await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'DONE', mutateTask, t, 'IN_PROGRESS', {
      reason: 'Kunde telefonisch einverstanden',
      onNotApproved,
    })
    expect(second).toBe(true)
    expect(mutateTask).toHaveBeenLastCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      status: 'DONE',
      estimateOverrideReason: 'Kunde telefonisch einverstanden',
    })
  })

  // AUT-3185: time still running on the task asks the office first; confirming repeats the change and ends the time.
  it('asks to end the running time instead of an error toast and repeats with endOpenLabor on confirm', async () => {
    const { toast } = await import('sonner')
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-err')
    const confirmHost = await import('@/features/actions/action-confirm-host')
    const confirmSpy = vi.spyOn(confirmHost, 'requestEntityActionConfirm').mockImplementation(() => undefined)
    const refusal = {
      response: { status: 409, data: { code: 'WORKSHOP_TASK_LABOR_RUNNING', mechanicName: 'Lukas Hofer' } },
    }
    const mutateTask = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce({})

    const saved = await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'DONE', mutateTask, t, 'IN_PROGRESS')

    expect(saved).toBe(false)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'orderDetail.laborRunning.body' }),
    )
    confirmSpy.mock.calls[0]?.[0].onConfirm()
    await vi.waitFor(() =>
      expect(mutateTask).toHaveBeenLastCalledWith({
        orderId: 'order-1',
        taskId: 'task-1',
        status: 'DONE',
        endOpenLabor: true,
      }),
    )
  })

  it('still shows the error toast for other task update failures', async () => {
    const { toast } = await import('sonner')
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-err')
    const onNotApproved = vi.fn()
    const mutateTask = vi.fn().mockRejectedValue(new Error('boom'))

    const saved = await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'DONE', mutateTask, t, 'IN_PROGRESS', {
      onNotApproved,
    })
    expect(saved).toBe(false)
    expect(onNotApproved).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith('orderDetail.toast.taskStatusUpdateFailed')
  })

  // AUT-949 Scenario 6: task status change shows a success toast with Undo that restores the previous status.
  it('shows a success toast with Undo for task status changes and restores previous status on Undo', async () => {
    const { toast } = await import('sonner')
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'toast-1')
    const mutateTask = vi.fn().mockResolvedValue({})

    await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'IN_PROGRESS', mutateTask, t, 'NOT_STARTED')

    expect(successSpy).toHaveBeenCalledWith(
      'orderDetail.toast.taskStatusUpdated',
      expect.objectContaining({
        action: expect.objectContaining({
          label: 'orderDetail.undoNotes.action',
          onClick: expect.any(Function),
        }),
      }),
    )

    const toastOptions = successSpy.mock.calls.at(-1)?.[1] as { action?: { onClick?: () => void } } | undefined
    toastOptions?.action?.onClick?.()

    await vi.waitFor(() => {
      expect(mutateTask).toHaveBeenLastCalledWith({
        orderId: 'order-1',
        taskId: 'task-1',
        status: 'NOT_STARTED',
      })
    })
    await vi.waitFor(() => {
      expect(successSpy).toHaveBeenCalledWith('orderDetail.toast.taskStatusUndone')
    })
    successSpy.mockRestore()
  })

  it('polls GET at 500ms after enqueue, keeps pending state during poll, and downloads the PDF', async () => {
    vi.useFakeTimers()
    const apiClient = await import('@/api/client')
    const downloadLib = await import('@/lib/download')
    const { toast } = await import('sonner')

    const pdfBlob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const fetchSpy = vi
      .spyOn(apiClient, 'fetchWithAuth')
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ message: 'Workshop PDF is not generated yet' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: async () => pdfBlob,
      } as Response)
    const downloadSpy = vi.spyOn(downloadLib, 'triggerBlobDownload').mockImplementation(() => {})
    const loadingSpy = vi.spyOn(toast, 'loading').mockImplementation(() => 'toast-pdf')
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'toast-pdf')
    const onPdfPendingChange = vi.fn()
    const mutateAsync = vi.fn().mockResolvedValue({ enqueued: true })

    try {
      const runPromise = runGenerateWorkshopJobCardPdf(row, {
        generatePdf: { mutateAsync, isPending: false } as never,
        t: germanFileNameT,
        onPdfPendingChange,
      })

      await vi.advanceTimersByTimeAsync(0)
      expect(mutateAsync).toHaveBeenCalledWith('order-1')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy).toHaveBeenNthCalledWith(
        1,
        '/api/workshop/orders/order-1/pdf',
        expect.objectContaining({ headers: { Accept: 'application/pdf' }, cache: 'no-store' }),
      )
      expect(onPdfPendingChange).toHaveBeenCalledWith(true)
      expect(onPdfPendingChange).not.toHaveBeenCalledWith(false)

      await vi.advanceTimersByTimeAsync(499)
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1)
      await runPromise

      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(downloadSpy).toHaveBeenCalledWith(pdfBlob, 'werkstattkarte_wo_1.pdf')
      expect(onPdfPendingChange).toHaveBeenLastCalledWith(false)
    } finally {
      fetchSpy.mockRestore()
      downloadSpy.mockRestore()
      loadingSpy.mockRestore()
      successSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('clears pending state and in-flight guard if toast.loading throws', async () => {
    const { toast } = await import('sonner')
    const loadingSpy = vi.spyOn(toast, 'loading').mockImplementation(() => {
      throw new Error('toast failed')
    })
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-err')
    const onPdfPendingChange = vi.fn()
    const mutateAsync = vi.fn().mockResolvedValue({ enqueued: false })

    try {
      await runGenerateWorkshopJobCardPdf(row, {
        generatePdf: { mutateAsync, isPending: false } as never,
        t,
        onPdfPendingChange,
      })

      expect(onPdfPendingChange).toHaveBeenNthCalledWith(1, true)
      expect(onPdfPendingChange).toHaveBeenLastCalledWith(false)
      expect(errorSpy).toHaveBeenCalledWith('orderDetail.toast.jobCardPdfFailed', undefined)
      expect(mutateAsync).not.toHaveBeenCalled()

      loadingSpy.mockImplementation(() => 'toast-ok')
      await runGenerateWorkshopJobCardPdf(row, {
        generatePdf: { mutateAsync, isPending: false } as never,
        t,
        onPdfPendingChange,
      })
      expect(mutateAsync).toHaveBeenCalledWith('order-1')
    } finally {
      loadingSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })
})

describe('stale mechanic assignment (AUT-3747)', () => {
  const stale = { status: 409, data: { code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED', orderNumber: 'WO-1', assignee: 'Lukas Hofer' } }

  it('names who has the order now instead of the generic failure', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    await runAssignWorkshopOrderMechanic('order-1', 'mech-1', null, vi.fn().mockRejectedValue(stale), t)
    expect(errorSpy).toHaveBeenCalledWith('WO-1 wurde inzwischen Lukas Hofer zugewiesen.')
    errorSpy.mockRestore()
  })

  it('sends no expected state when the current mechanic is unknown', async () => {
    const mutateAssign = vi.fn().mockResolvedValue({})
    await runAssignWorkshopOrderMechanic('order-1', 'mech-1', undefined, mutateAssign, t)
    expect(mutateAssign).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: 'mech-1' })
  })
})
