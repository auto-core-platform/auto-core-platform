import type { LineItemSaveFailure } from '@/components/workshop/task-line-item-limits'
import { Plus, Search, Trash2 } from 'lucide-react'
import { NEW_TASK_INPUT_ID } from '@/features/workshop/task-capture-anchor'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { PICKERL_TASK_TITLE } from '@/features/workshop/pickerl.constants'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { TaskLineItemEditorWithLimits } from '@/components/workshop/TaskLineItemEditorWithLimits'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import { serviceDateOf, type LaborResolveContext } from '@/components/workshop/labor-resolution'
import { TaskLineItemsFooter } from '@/components/workshop/TaskLineItemsFooter'
import { TaskCostBearerControl } from '@/components/workshop/TaskCostBearerControl'
import { TaskCostBearerPaletteActions } from '@/components/workshop/TaskCostBearerPaletteActions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  sanitizeActionIdSegment,
  WORKSHOP_TASK_STATUSES,
} from '@/features/actions/work-order-row-actions'
import type { TaskTotals } from '../hooks/useWorkshopCalculations'
import { WorkshopTaskInspectionChecklist } from '@/components/workshop/WorkshopTaskInspectionChecklist'
import {
  WorkOrderDetailActionButton,
  type WorkOrderDetailActionBinding,
} from './WorkOrderDetailActionButton'

function taskFeesSegment(fees: number, segment: string) {
  if (fees <= 0) return ''
  return segment
}

function TaskStatusPicker({
  task,
  readOnly,
  onChange,
}: {
  task: WorkshopTask
  readOnly: boolean
  onChange: (taskId: string, status: WorkshopTaskStatus) => void
}) {
  const { t } = useTranslation('workshop')
  const { t: statusLabel } = useTranslation('enums')
  const options = WORKSHOP_TASK_STATUSES.map((status) => ({
    value: status,
    label: statusLabel(`status.${status}`),
  }))

  if (readOnly) {
    return <StatusBadge status={task.status} />
  }

  return (
    <InlineEditCommandPicker
      value={task.status}
      options={options}
      saveMode='optimistic'
      appearance='badge'
      badgeStatus={task.status}
      ariaLabel={t('taskList.statusAria')}
      emptyText={statusLabel(`status.${task.status}`)}
      className='w-auto shrink-0'
      testId={`task-status-picker-${task.id}`}
      onSave={(status) => onChange(task.id, status as WorkshopTaskStatus)}
    />
  )
}

type WorkshopOrderWithLegacyReportedIssue = WorkshopOrder & { reported_issue?: string | null }

export interface TaskListProps {
  order: WorkshopOrderWithLegacyReportedIssue
  tasks: WorkshopTask[]
  rawTaskTotals: Map<string, TaskTotals>
  isLocked: boolean
  isAddingTask?: boolean
  newTaskTitle: string
  expandedTaskId: string | null
  onNewTaskTitleChange: (value: string) => void
  onAddTask: () => void
  onToggleTask: (taskId: string, checked: boolean) => void
  onTaskStatusChange: (taskId: string, status: WorkshopTaskStatus) => void
  onExpandedTaskIdChange: (taskId: string | null) => void
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[]) => void | Promise<LineItemSaveFailure | undefined>
  onTaskMechanicNotesChange: (taskId: string, notes: string) => void
  onTaskDelete: (taskId: string) => void
  canDeleteTask: boolean
  isDeletingTask: boolean
  onSaveReportedIssue: (value: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
  onSaveNotes: (value: string) => void
  undoNotesAction?: React.ReactNode
  onOpenFitmentSearch?: (taskId: string) => void
  actionBinding: WorkOrderDetailActionBinding
  /** The new-task field, focused when Cmd+K runs the add-task action. */
  newTaskInputRef?: React.Ref<HTMLInputElement>
}

export function TaskList({
  onSaveReportedIssue,
  onSavePriority,
  onSaveNotes,
  undoNotesAction,
  onToggleTask,
  onTaskStatusChange,
  onExpandedTaskIdChange,
  onTaskLineItemsChange,
  onTaskMechanicNotesChange,
  onTaskDelete,
  onOpenFitmentSearch,
  ...sections
}: TaskListProps) {
  const actions = {
    onToggleTask,
    onTaskStatusChange,
    onExpandedTaskIdChange,
    onTaskLineItemsChange,
    onTaskMechanicNotesChange,
    onTaskDelete,
    onOpenFitmentSearch,
  }
  return (
    <>
      <TaskCostBearerPaletteActions
        workshopOrderId={sections.order.id}
        orderLabel={sections.order.order_number ?? sections.order.id}
        tasks={sections.tasks}
        readOnly={sections.isLocked}
      />
      <ReportedIssueCard
        order={sections.order}
        isLocked={sections.isLocked}
        onSave={onSaveReportedIssue}
        onSavePriority={onSavePriority}
      />
      <RepairTasksCard {...sections} actions={actions} />
      <InternalNotesCard
        order={sections.order}
        isLocked={sections.isLocked}
        onSave={onSaveNotes}
        undoNotesAction={undoNotesAction}
      />
    </>
  )
}

type TaskRowActions = Pick<
  TaskListProps,
  | 'onToggleTask'
  | 'onTaskStatusChange'
  | 'onExpandedTaskIdChange'
  | 'onTaskLineItemsChange'
  | 'onTaskMechanicNotesChange'
  | 'onTaskDelete'
  | 'onOpenFitmentSearch'
>

type RepairTasksCardProps = Omit<
  TaskListProps,
  'onSaveReportedIssue' | 'onSavePriority' | 'onSaveNotes' | 'undoNotesAction' | keyof TaskRowActions
> & { actions: TaskRowActions }

function RepairTasksCard({
  order,
  tasks,
  rawTaskTotals,
  isLocked,
  isAddingTask = false,
  newTaskTitle,
  expandedTaskId,
  onNewTaskTitleChange,
  onAddTask,
  canDeleteTask,
  isDeletingTask,
  actions,
  actionBinding,
  newTaskInputRef,
}: RepairTasksCardProps) {
  const { t } = useTranslation('workshop')
  const laborContext = {
    vehicleId: order.vehicle_id,
    customerId: order.customer_id,
    date: serviceDateOf(order.scheduled_start_at ?? order.scheduledStartAt),
  }

  return (
    <Card>
      <CardHeader className='pb-3'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <CardTitle className='text-base font-semibold'>{t('taskList.repairTasks')}</CardTitle>
          <TaskQuickAddForm
            newTaskTitle={newTaskTitle}
            isLocked={isLocked}
            isAddingTask={isAddingTask}
            onNewTaskTitleChange={onNewTaskTitleChange}
            onAddTask={onAddTask}
            actionBinding={actionBinding}
            inputRef={newTaskInputRef}
          />
        </div>
      </CardHeader>
      <CardContent className='space-y-2'>
        {tasks.length === 0 && (
          <Empty className='p-6 md:p-6'>
            <EmptyDescription>{t('taskList.noTasks')}</EmptyDescription>
          </Empty>
        )}
        {tasks.map((task) => (
          <TaskAccordionRow
            key={task.id}
            task={task}
            workshopOrderId={order.id}
            laborContext={laborContext}
            totals={rawTaskTotals.get(task.id)}
            isExpanded={expandedTaskId === task.id}
            isLocked={isLocked}
            onToggleTask={actions.onToggleTask}
            onTaskStatusChange={actions.onTaskStatusChange}
            onToggleExpanded={() =>
              actions.onExpandedTaskIdChange(expandedTaskId === task.id ? null : task.id)
            }
            onTaskLineItemsChange={actions.onTaskLineItemsChange}
            onTaskMechanicNotesChange={actions.onTaskMechanicNotesChange}
            onTaskDelete={actions.onTaskDelete}
            canDeleteTask={canDeleteTask}
            isDeletingTask={isDeletingTask}
            onOpenFitmentSearch={actions.onOpenFitmentSearch}
            actionBinding={actionBinding}
          />
        ))}
      </CardContent>
    </Card>
  )
}

interface InternalNotesCardProps {
  order: WorkshopOrder
  isLocked: boolean
  onSave: (value: string) => void
  undoNotesAction?: React.ReactNode
}

function InternalNotesCard({ order, isLocked, onSave, undoNotesAction }: InternalNotesCardProps) {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader className='pb-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-base font-semibold'>{t('taskList.internalNotes')}</CardTitle>
          {undoNotesAction}
        </div>
      </CardHeader>
      <CardContent>
        <InlineEdit
          mode='textarea'
          rows={5}
          placeholder={t('taskList.internalNotesPlaceholder')}
          value={order.notes || ''}
          readOnly={isLocked}
          onSave={onSave}
          emptyText={t(isLocked ? 'taskList.internalNotesNone' : 'taskList.internalNotesEmpty')}
          ariaLabel={t('taskList.internalNotesAria')}
        />
      </CardContent>
    </Card>
  )
}

interface ReportedIssueCardProps {
  order: WorkshopOrderWithLegacyReportedIssue
  isLocked: boolean
  onSave: (value: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
}

const NO_PRIORITY = 'NONE'

function ReportedIssueCard({ order, isLocked, onSave, onSavePriority }: ReportedIssueCardProps) {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader className='pb-3'>
        <div className='flex items-center justify-between'>
          <CardTitle className='text-base font-semibold'>{t('taskList.reportedIssue')}</CardTitle>
          <Select
            value={order.priority ?? NO_PRIORITY}
            disabled={isLocked}
            onValueChange={(value) =>
              onSavePriority(value === NO_PRIORITY ? null : (value as NonNullable<WorkshopOrder['priority']>))
            }
          >
            <SelectTrigger className='h-8 w-auto min-w-36 max-md:h-11' aria-label={t('taskList.priorityAria')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PRIORITY}>{t('taskList.priority.none')}</SelectItem>
              <SelectItem value='NORMAL'>{t('taskList.priority.NORMAL')}</SelectItem>
              <SelectItem value='HIGH'>{t('taskList.priority.HIGH')}</SelectItem>
              <SelectItem value='URGENT'>{t('taskList.priority.URGENT')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className='text-sm leading-relaxed'>
        <InlineEdit
          mode='textarea'
          rows={4}
          placeholder={t('taskList.reportedIssuePlaceholder')}
          value={order.reportedIssue || order.reported_issue || ''}
          readOnly={isLocked}
          onSave={onSave}
          emptyText={t('taskList.reportedIssueEmpty')}
          ariaLabel={t('taskList.reportedIssueAria')}
        />
      </CardContent>
    </Card>
  )
}

const ADD_TASK_REASON_ID = 'task-add-reason'

interface TaskQuickAddFormProps {
  newTaskTitle: string
  isLocked: boolean
  isAddingTask: boolean
  onNewTaskTitleChange: (value: string) => void
  onAddTask: () => void
  actionBinding: WorkOrderDetailActionBinding
  inputRef?: React.Ref<HTMLInputElement>
}

function TaskQuickAddForm({
  newTaskTitle,
  isLocked,
  isAddingTask,
  onNewTaskTitleChange,
  onAddTask,
  actionBinding,
  inputRef,
}: TaskQuickAddFormProps) {
  const { t } = useTranslation('workshop')
  const addReason = !isLocked && newTaskTitle.trim() === '' ? t('taskList.addTaskNeedsTitle') : null

  return (
    <div className='flex w-full flex-col gap-1 sm:max-w-md'>
      <div className='flex w-full items-center gap-2'>
        <Input
          ref={inputRef}
          id={NEW_TASK_INPUT_ID}
          value={newTaskTitle}
          onChange={(e) => onNewTaskTitleChange(e.target.value)}
          enterKeyHint='send'
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (!isLocked && !isAddingTask) {
                onAddTask()
              }
            }
          }}
          placeholder={t('taskList.newTaskPlaceholder')}
          aria-label={t('taskList.newTaskPlaceholder')}
          aria-required={true}
          aria-describedby={disabledReasonDescribedBy(ADD_TASK_REASON_ID, addReason)}
          className='h-11 sm:h-8 min-w-0 flex-1'
          disabled={isLocked}
        />
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={ENTITY_ACTION_IDS.workOrderAddTask}
          page={{ addTask: onAddTask }}
          whenUnavailable='disable'
          variant='outline'
          size='sm'
          className='h-11 sm:h-8 shrink-0'
          disabled={isLocked || isAddingTask || addReason !== null}
          aria-describedby={disabledReasonDescribedBy(ADD_TASK_REASON_ID, addReason)}
          icon={Plus}
          iconClassName='mr-1 h-3.5 w-3.5'
          label={t('taskList.addTask')}
        />
      </div>
      <DisabledReason id={ADD_TASK_REASON_ID} reason={addReason} />
    </div>
  )
}

interface TaskAccordionRowProps {
  task: WorkshopTask
  workshopOrderId: string
  laborContext: LaborResolveContext
  totals: TaskTotals | undefined
  isExpanded: boolean
  isLocked: boolean
  onToggleTask: (taskId: string, checked: boolean) => void
  onTaskStatusChange: (taskId: string, status: WorkshopTaskStatus) => void
  onToggleExpanded: () => void
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[]) => void | Promise<LineItemSaveFailure | undefined>
  onTaskMechanicNotesChange: (taskId: string, notes: string) => void
  onTaskDelete: (taskId: string) => void
  canDeleteTask: boolean
  isDeletingTask: boolean
  onOpenFitmentSearch?: (taskId: string) => void
  actionBinding: WorkOrderDetailActionBinding
}

function TaskRowFace({
  task,
  totalLabel,
  summary,
  isExpanded,
  isLocked,
  onToggleExpanded,
  onTaskStatusChange,
}: {
  task: WorkshopTask
  totalLabel: string
  summary: string
  isExpanded: boolean
  isLocked: boolean
  onToggleExpanded: () => void
  onTaskStatusChange: (taskId: string, status: WorkshopTaskStatus) => void
}) {
  const titleClass = task.done ? 'line-through text-muted-foreground' : ''
  return (
    <div className='relative min-w-0 flex-1'>
      <button
        type='button'
        className='grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        aria-expanded={isExpanded}
        onClick={onToggleExpanded}
      >
        <span className={`min-w-0 text-sm ${titleClass}`}>{task.title}</span>
        <span className='text-sm font-semibold'>{totalLabel}</span>
        <span className='invisible col-start-3 row-start-1' aria-hidden='true'>
          <StatusBadge status={task.status} />
        </span>
        <span className='col-span-3 text-xs text-muted-foreground'>{summary}</span>
      </button>
      <div className='absolute right-0 top-0'>
        <TaskStatusPicker task={task} readOnly={isLocked} onChange={onTaskStatusChange} />
      </div>
    </div>
  )
}

type TaskRowActionsProps = Pick<
  TaskAccordionRowProps,
  'task' | 'isLocked' | 'onOpenFitmentSearch' | 'onTaskDelete' | 'canDeleteTask' | 'isDeletingTask' | 'actionBinding'
>

/** Fitment search and delete of an expanded task: registry actions, the same entries Cmd+K offers per task. */
function TaskRowActions({
  task,
  isLocked,
  onOpenFitmentSearch,
  onTaskDelete,
  canDeleteTask,
  isDeletingTask,
  actionBinding,
}: TaskRowActionsProps) {
  const { t } = useTranslation('workshop')
  const taskSegment = sanitizeActionIdSegment(task.id)
  const page = { openFitmentSearch: onOpenFitmentSearch, requestDeleteTask: onTaskDelete }

  return (
    <div className='flex items-center gap-2'>
      {!isLocked && onOpenFitmentSearch && (
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={`${ENTITY_ACTION_IDS.workOrderFitmentSearch}.${taskSegment}`}
          page={page}
          variant='outline'
          size='sm'
          className='h-8'
          data-testid='open-fitment-search-button'
          icon={Search}
          iconClassName='mr-1.5 h-3.5 w-3.5'
          label={t('taskList.fitmentSearch')}
        />
      )}
      <WorkOrderDetailActionButton
        binding={actionBinding}
        actionId={`${ENTITY_ACTION_IDS.workOrderDeleteTask}.${taskSegment}`}
        page={page}
        whenUnavailable='disable'
        variant='ghost'
        size='sm'
        className='h-8 text-destructive hover:text-destructive'
        disabled={!canDeleteTask || isDeletingTask}
        icon={Trash2}
        iconClassName='mr-1.5 h-3.5 w-3.5'
        label={t('taskList.deleteTask')}
      />
    </div>
  )
}

const EMPTY_TASK_TOTALS = {
  parts: 0,
  fees: 0,
  labor: 0,
  total: 0,
  laborStandardHours: 0,
  laborActualHours: 0,
  laborInternalCost: 0,
  hasLaborCostData: false,
}

export function toTaskLineItems(task: TaskAccordionRowProps['task']): TaskLineItem[] {
  return (task.lineItems ?? []).map((item, index) => ({
    id: item.id ?? `tmp-${task.id}-${index}`,
    type: item.type,
    itemNo: item.itemNo,
    description: item.description,
    requestedText: item.requestedText ?? null,
    qty: item.qty,
    unitPrice: item.unitPrice,
    laborOperationId: item.laborOperationId,
    standardAw: item.standardAw ?? null,
    actualHours: item.actualHours ?? null,
    internalCostRate: item.internalCostRate ?? null,
    catalogItemId: item.catalogItemId ?? null,
    partExecutionStatus: item.partExecutionStatus ?? null,
    blocksCompletion: item.blocksCompletion === true,
  }))
}

function countLineTypes(lineItems: TaskLineItem[]) {
  const count = (type: TaskLineItem['type']) => lineItems.filter((item) => item.type === type).length
  return { partsCount: count('PART'), feesCount: count('FEE'), laborCount: count('LABOR') }
}

type TaskRowDetailsProps = Pick<
  TaskAccordionRowProps,
  | 'task'
  | 'workshopOrderId'
  | 'laborContext'
  | 'isLocked'
  | 'onTaskLineItemsChange'
  | 'onTaskMechanicNotesChange'
  | 'onOpenFitmentSearch'
  | 'onTaskDelete'
  | 'canDeleteTask'
  | 'isDeletingTask'
  | 'actionBinding'
> & { lineItems: TaskLineItem[] }

function TaskRowDetails({
  task,
  workshopOrderId,
  laborContext,
  lineItems,
  isLocked,
  onTaskLineItemsChange,
  onTaskMechanicNotesChange,
  onOpenFitmentSearch,
  onTaskDelete,
  canDeleteTask,
  isDeletingTask,
  actionBinding,
}: TaskRowDetailsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-4 border-t px-3 py-4'>
      <div className='flex items-center justify-between gap-3'>
        <div>
          <div className='text-sm font-semibold'>{task.title}</div>
          <div className='mt-1 text-xs text-muted-foreground'>{t('taskList.taskDetails')}</div>
        </div>
        <TaskRowActions
          task={task}
          isLocked={isLocked}
          onOpenFitmentSearch={onOpenFitmentSearch}
          onTaskDelete={onTaskDelete}
          canDeleteTask={canDeleteTask}
          isDeletingTask={isDeletingTask}
          actionBinding={actionBinding}
        />
      </div>

      {task.title === PICKERL_TASK_TITLE ? (
        <WorkshopTaskInspectionChecklist
          orderId={workshopOrderId}
          taskId={task.id}
          readOnly={isLocked}
        />
      ) : null}

      <TaskLineItemEditorWithLimits
        workshopOrderId={workshopOrderId}
        laborContext={laborContext}
        taskId={task.id}
        lineItems={lineItems}
        readOnly={isLocked}
        onLineItemsChange={(items) => onTaskLineItemsChange(task.id, items)}
      />
      <TaskLineItemsFooter workshopOrderId={workshopOrderId} taskId={task.id} vehicleId={laborContext.vehicleId} locked={isLocked} />

      <TaskCostBearerControl workshopOrderId={workshopOrderId} task={task} readOnly={isLocked} />

      <div className='space-y-2'>
        <div className='text-sm font-semibold'>{t('taskList.mechanicNotes')}</div>
        <InlineEdit
          mode='textarea'
          rows={4}
          placeholder={t('taskList.mechanicNotesPlaceholder')}
          value={task.mechanicNotes ?? ''}
          readOnly={isLocked}
          onSave={(notes) => onTaskMechanicNotesChange(task.id, notes)}
          emptyText={t('taskList.mechanicNotesEmpty')}
          ariaLabel={t('taskList.mechanicNotesAria')}
        />
      </div>
    </div>
  )
}

function TaskAccordionRow({
  task,
  workshopOrderId,
  laborContext,
  totals,
  isExpanded,
  isLocked,
  onToggleTask,
  onTaskStatusChange,
  onToggleExpanded,
  onTaskLineItemsChange,
  onTaskMechanicNotesChange,
  onTaskDelete,
  canDeleteTask,
  isDeletingTask,
  onOpenFitmentSearch,
  actionBinding,
}: TaskAccordionRowProps) {
  const { t } = useTranslation('workshop')
  const lineItems = toTaskLineItems(task)
  const { partsCount, feesCount, laborCount } = countLineTypes(lineItems)
  const taskTotals = totals ?? EMPTY_TASK_TOTALS

  const partsLabel = t('taskList.parts', { count: partsCount })
  const feesLabel = t('taskList.fees', { count: feesCount })
  const laborLabel = t('taskList.labor', { count: laborCount })
  const feesSegment = taskFeesSegment(
    taskTotals.fees,
    t('taskList.feesSegment', { amount: formatCurrency(taskTotals.fees) }),
  )
  const summary = t('taskList.taskSummary', {
    parts: partsLabel,
    fees: feesLabel,
    labor: laborLabel,
    partsTotal: formatCurrency(taskTotals.parts),
    feesSegment,
    laborTotal: formatCurrency(taskTotals.labor),
    stdHours: formatNumber(taskTotals.laborStandardHours, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
    actualHours: formatNumber(taskTotals.laborActualHours, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
  })

  return (
    <div
      data-workshop-task-row='true'
      data-workshop-task-id={task.id}
      tabIndex={-1}
      className='w-full scroll-mt-20 rounded-lg border transition-colors hover:bg-accent focus:outline-none'
    >
      <div className='flex items-start gap-3 px-3 py-2.5'>
        {/* The 16px box stays, the label gives it the 44px touch area of the list rows (AUT-1064 convention). */}
        <Label className='flex max-sm:size-11 pointer-coarse:size-11 shrink-0 cursor-pointer items-center justify-center'>
          <Checkbox
            checked={task.done}
            onCheckedChange={(checked) => onToggleTask(task.id, checked === true)}
            disabled={isLocked}
            onClick={(event) => event.stopPropagation()}
            aria-label={
              task.done
                ? t('taskList.markIncomplete', { title: task.title })
                : t('taskList.markComplete', { title: task.title })
            }
          />
        </Label>
        <TaskRowFace
          task={task}
          totalLabel={formatCurrency(taskTotals.total)}
          summary={summary}
          isExpanded={isExpanded}
          isLocked={isLocked}
          onToggleExpanded={onToggleExpanded}
          onTaskStatusChange={onTaskStatusChange}
        />
      </div>

      {isExpanded && (
        <TaskRowDetails
          task={task}
          workshopOrderId={workshopOrderId}
          laborContext={laborContext}
          lineItems={lineItems}
          isLocked={isLocked}
          onTaskLineItemsChange={onTaskLineItemsChange}
          onTaskMechanicNotesChange={onTaskMechanicNotesChange}
          onOpenFitmentSearch={onOpenFitmentSearch}
          onTaskDelete={onTaskDelete}
          canDeleteTask={canDeleteTask}
          isDeletingTask={isDeletingTask}
          actionBinding={actionBinding}
        />
      )}
    </div>
  )
}
