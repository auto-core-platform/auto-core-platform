import { ChevronRight, Plus, Search, Trash2, StickyNote } from 'lucide-react'
import { NEW_TASK_INPUT_ID } from '@/features/workshop/task-capture-anchor'
import { useRef } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { LineGroupTable, type LineGroupColumn } from '@/components/document/LineGroupTable'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { CoreLineSettingsContext, LineTaxRatesContext, TaskCoreLinesContext } from '@/components/workshop/line-tax-rates-context'
import { TaskLineItemEditor } from '@/components/workshop/TaskLineItemEditor'
import { OrderDiscountAllLines } from './OrderDiscountAllLines'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import { serviceDateOf, type LaborResolveContext } from '@/components/workshop/labor-resolution'
import { TaskLineItemsFooter } from '@/components/workshop/TaskLineItemsFooter'
import { TaskLaborEntries } from '@/components/workshop/TaskLaborEntries'
import { TaskMandatoryControl } from '@/components/workshop/TaskMandatoryControl'
import { TaskCostBearerControl } from '@/components/workshop/TaskCostBearerControl'
import { TaskRecallPayerNote } from '@/components/workshop/TaskRecallPayerNote'
import { TaskCostBearerPaletteActions } from '@/components/workshop/TaskCostBearerPaletteActions'
import { TaskMechanicControl } from '@/components/workshop/TaskMechanicControl'
import { TaskMechanicPaletteActions } from '@/components/workshop/TaskMechanicPaletteActions'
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

export type PickerlTaskOption = { checked: boolean; onChange: (checked: boolean) => void }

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
  /** AUT-3204: add the new task as §57a with its checklist; absent where the tenant has no §57a. */
  pickerlOption?: PickerlTaskOption
  onToggleTask: (taskId: string, checked: boolean) => void
  onTaskStatusChange: (taskId: string, status: WorkshopTaskStatus) => void
  onExpandedTaskIdChange: (taskId: string | null) => void
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[], options?: { returnLocationId?: string }) => void
  onTaskMechanicNotesChange: (taskId: string, notes: string, knownValue?: string) => Promise<void> | void
  onTaskDelete: (taskId: string) => void
  canDeleteTask: boolean
  isDeletingTask: boolean
  /** `knownValue` is the text the edit started from (AUT-4018). */
  onSaveReportedIssue: (value: string, knownValue?: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
  /** Main column content between the reported issue and the repair tasks (the estimate card). */
  estimate?: React.ReactNode
  /** Main column content below the repair tasks (e.g. waiting tasks). */
  afterTasks?: React.ReactNode
  onOpenFitmentSearch?: (taskId: string) => void
  actionBinding: WorkOrderDetailActionBinding
  /** The new-task field, focused when Cmd+K runs the add-task action. */
  newTaskInputRef?: React.Ref<HTMLInputElement>
}

/** Main column of the order: reported issue, estimate, repair tasks. The context column renders `InternalNotesCard`. */
export function TaskList({
  onSaveReportedIssue,
  onSavePriority,
  onToggleTask,
  onTaskStatusChange,
  onExpandedTaskIdChange,
  onTaskLineItemsChange,
  onTaskMechanicNotesChange,
  onTaskDelete,
  onOpenFitmentSearch,
  estimate,
  afterTasks,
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
      <TaskMechanicPaletteActions order={sections.order} tasks={sections.tasks} />
      <ReportedIssueCard
        order={sections.order}
        isLocked={sections.isLocked}
        onSave={onSaveReportedIssue}
        onSavePriority={onSavePriority}
      />
      {estimate}
      {!sections.isLocked && (
        <OrderDiscountAllLines
          tasks={sections.tasks.map((task) => ({ id: task.id, costBearer: task.cost_bearer, lines: toTaskLineItems(task) }))}
          onTaskLineItemsChange={onTaskLineItemsChange}
        />
      )}
      <LineTaxRatesContext.Provider value={sections.order.allowedTaxRates}>
        <CoreLineSettingsContext.Provider value={sections.order.coreLineSettings}>
          <RepairTasksCard {...sections} actions={actions} />
        </CoreLineSettingsContext.Provider>
      </LineTaxRatesContext.Provider>
      {afterTasks}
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
  'onSaveReportedIssue' | 'onSavePriority' | 'estimate' | 'afterTasks' | keyof TaskRowActions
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
  pickerlOption,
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
    billToCustomerId: order.bill_to_customer_id,
    date: serviceDateOf(order.scheduled_start_at ?? order.scheduledStartAt),
  }
  const totalsOf = (task: WorkshopTask) => rawTaskTotals.get(task.id) ?? EMPTY_TASK_TOTALS

  const columns: LineGroupColumn<WorkshopTask>[] = [
    {
      id: 'task',
      header: t('taskList.columns.task'),
      mobileArea: 'title',
      cell: (task, state) => (
        <div className='min-w-0'>
          <TaskTitleCell
            task={task}
            isLocked={isLocked}
            expanded={state.expanded}
            detailId={state.detailId}
            onToggleExpanded={state.toggle}
            onToggleTask={actions.onToggleTask}
          />
          {/* A small indent only: on a phone the full width is needed for the name. */}
          <div className='pl-3 sm:pl-6'>
            <TaskMechanicControl order={order} task={task} />
          </div>
        </div>
      ),
    },
    {
      id: 'hours',
      header: t('taskList.columns.hours'),
      className: 'w-20',
      cell: (task) => <TaskHoursCell hours={totalsOf(task).laborStandardHours} />,
    },
    {
      id: 'parts',
      header: t('taskList.columns.parts'),
      className: 'w-16',
      cell: (task) => <TaskPartsCell lineItems={toTaskLineItems(task)} />,
    },
    {
      id: 'status',
      header: t('taskList.columns.status'),
      mobileArea: 'badge',
      className: 'w-36',
      cell: (task) => <TaskStatusPicker task={task} readOnly={isLocked} onChange={actions.onTaskStatusChange} />,
    },
    {
      id: 'net',
      header: t('taskList.columns.net'),
      align: 'end',
      mobileArea: 'amount',
      className: 'w-24',
      // An open task shows its sum in the line editor below, so the row does not repeat it (AUT-2449).
      cell: (task) =>
        expandedTaskId === task.id ? null : (
          <span className='whitespace-nowrap font-semibold tabular-nums' data-testid={`task-net-${task.id}`}>
            {formatCurrency(totalsOf(task).total)}
          </span>
        ),
    },
  ]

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
        {pickerlOption && <PickerlTaskCheckbox option={pickerlOption} disabled={isLocked || isAddingTask} />}
      </CardHeader>
      <CardContent>
        <LineGroupTable
          columns={columns}
          rows={tasks}
          getRowId={(task) => task.id}
          label={t('taskList.tableLabel')}
          expandedRowId={expandedTaskId}
          onExpandedRowIdChange={actions.onExpandedTaskIdChange}
          getRowProps={(task) => ({
            'data-workshop-task-row': 'true',
            'data-workshop-task-id': task.id,
            tabIndex: -1,
            className: 'scroll-mt-20',
          })}
          emptyState={
            <Empty className='p-6 md:p-6'>
              <EmptyDescription>{t('taskList.noTasks')}</EmptyDescription>
            </Empty>
          }
          renderDetail={(task) => (
            <TaskRowDetails
              task={task}
              workshopOrderId={order.id}
              laborContext={laborContext}
              lineItems={toTaskLineItems(task)}
              isLocked={isLocked}
              onTaskLineItemsChange={actions.onTaskLineItemsChange}
              onTaskMechanicNotesChange={actions.onTaskMechanicNotesChange}
              onOpenFitmentSearch={actions.onOpenFitmentSearch}
              onTaskDelete={actions.onTaskDelete}
              canDeleteTask={canDeleteTask}
              isDeletingTask={isDeletingTask}
              actionBinding={actionBinding}
            />
          )}
        />
      </CardContent>
    </Card>
  )
}

/** Checkbox (done) and the expand toggle with the task title: the first column of the task table. */
function TaskTitleCell({
  task,
  isLocked,
  expanded,
  detailId,
  onToggleExpanded,
  onToggleTask,
}: {
  task: WorkshopTask
  isLocked: boolean
  expanded: boolean
  detailId: string
  onToggleExpanded: () => void
  onToggleTask: (taskId: string, checked: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex min-w-0 items-center gap-2'>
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
      <button
        type='button'
        className='flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11'
        aria-expanded={expanded}
        aria-controls={expanded ? detailId : undefined}
        onClick={onToggleExpanded}
      >
        <ChevronRight
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', expanded && 'rotate-90')}
          aria-hidden='true'
        />
        <span className={cn('min-w-0 break-words text-sm font-medium', task.done && 'text-muted-foreground line-through')}>
          {task.title}
        </span>
        <TaskNoteMark notes={task.mechanicNotes} />
      </button>
    </div>
  )
}

/** AUT-4463: the row says that the mechanic wrote a note, without opening the task. */
function TaskNoteMark({ notes }: { notes: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!notes?.trim()) return null
  return (
    <Badge variant='outline' className='ml-1 shrink-0 gap-1'>
      <StickyNote className='h-3 w-3' aria-hidden='true' />
      {t('taskList.hasMechanicNote')}
    </Badge>
  )
}

/** Planned labor time of the task in hours (the app plans in Std., not AW). */
function TaskHoursCell({ hours }: { hours: number }) {
  const { t } = useTranslation('workshop')
  if (!(hours > 0)) return <span aria-label={t('taskList.noHours')}>–</span>
  return (
    <span className='tabular-nums'>
      {t('taskList.hoursValue', { hours: formatNumber(hours, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}
    </span>
  )
}

/** Count of the part lines and, when the data has it, how many of them are not yet staged. */
function TaskPartsCell({ lineItems }: { lineItems: TaskLineItem[] }) {
  const { t } = useTranslation('workshop')
  const parts = lineItems.filter((item) => item.type === 'PART' && item.partExecutionStatus !== 'CANCELLED')
  if (parts.length === 0) return <span aria-label={t('taskList.noParts')}>–</span>
  const open = parts.filter((item) => item.partExecutionStatus === 'REQUESTED' || item.partExecutionStatus === 'PENDING_PICK').length
  return (
    <span className='tabular-nums'>
      {parts.length}
      {open > 0 ? <span className='ml-1.5 text-xs font-medium text-warning'>{t('taskList.partsOpen', { count: open })}</span> : null}
    </span>
  )
}

export interface InternalNotesCardProps {
  order: WorkshopOrder
  isLocked: boolean
  onSave: (value: string, knownValue?: string) => void
  undoNotesAction?: React.ReactNode
}

export function InternalNotesCard({ order, isLocked, onSave, undoNotesAction }: InternalNotesCardProps) {
  const { t } = useTranslation('workshop')
  const knownNotes = useRef<string>(undefined)

  return (
    <Card>
      <CardHeader className='pb-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-base font-semibold'>{t('taskList.internalNotes')}</CardTitle>
          {undoNotesAction}
        </div>
        <p className='text-sm text-muted-foreground'>{t('taskList.internalNotesVisibility')}</p>
      </CardHeader>
      <CardContent>
        <InlineEdit
          mode='textarea'
          rows={5}
          placeholder={t('taskList.internalNotesPlaceholder')}
          value={order.notes || ''}
          readOnly={isLocked}
          onEditStart={(value) => (knownNotes.current = value)}
          onSave={(value) => onSave(value, knownNotes.current)}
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
  onSave: (value: string, knownValue?: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
}

const DEFAULT_PRIORITY = 'NORMAL'

function ReportedIssueCard({ order, isLocked, onSave, onSavePriority }: ReportedIssueCardProps) {
  const { t } = useTranslation('workshop')
  const knownIssue = useRef<string>(undefined)

  return (
    <Card>
      <CardHeader className='pb-3'>
        <div className='flex flex-col gap-2 md:flex-row md:items-center md:justify-between'>
          <CardTitle className='text-base font-semibold'>{t('taskList.reportedIssue')}</CardTitle>
          <div className='flex items-center gap-2'>
            <Label htmlFor='order-priority' className='text-sm text-muted-foreground'>
              {t('taskList.priorityAria')}
            </Label>
            <Select
              value={order.priority ?? DEFAULT_PRIORITY}
              disabled={isLocked}
              onValueChange={(value) => onSavePriority(value as NonNullable<WorkshopOrder['priority']>)}
            >
              <SelectTrigger id='order-priority' className='h-8 w-auto min-w-32 max-md:h-11'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='NORMAL'>{t('taskList.priority.NORMAL')}</SelectItem>
                <SelectItem value='HIGH'>{t('taskList.priority.HIGH')}</SelectItem>
                <SelectItem value='URGENT'>{t('taskList.priority.URGENT')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className='text-sm leading-relaxed'>
        <InlineEdit
          mode='textarea'
          rows={4}
          placeholder={t('taskList.reportedIssuePlaceholder')}
          value={order.reportedIssue || order.reported_issue || ''}
          readOnly={isLocked}
          onEditStart={(value) => (knownIssue.current = value)}
          onSave={(value) => onSave(value, knownIssue.current)}
          emptyText={t('taskList.reportedIssueEmpty')}
          ariaLabel={t('taskList.reportedIssueAria')}
        />
      </CardContent>
    </Card>
  )
}

/** AUT-3204: its own line under the header, so the quick-add input stays level with the card title. */
function PickerlTaskCheckbox({ option, disabled }: { option: PickerlTaskOption; disabled: boolean }) {
  const { t } = useTranslation('workshop')

  return (
    <label className='flex min-h-11 sm:min-h-8 items-center gap-2 text-sm sm:self-end'>
      <Checkbox
        checked={option.checked}
        disabled={disabled}
        onCheckedChange={(checked) => option.onChange(checked === true)}
      />
      {t('taskList.pickerlOption')}
    </label>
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
          aria-label={t('taskList.newTaskLabel')}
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

type TaskRowActionsProps = {
  task: WorkshopTask
  isLocked: boolean
  onOpenFitmentSearch?: (taskId: string) => void
  onTaskDelete: (taskId: string) => void
  canDeleteTask: boolean
  isDeletingTask: boolean
  actionBinding: WorkOrderDetailActionBinding
}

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
    <div className='flex flex-wrap items-center gap-2'>
      {!isLocked && onOpenFitmentSearch && (
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={`${ENTITY_ACTION_IDS.workOrderFitmentSearch}.${taskSegment}`}
          page={page}
          variant='outline'
          size='sm'
          className='h-11 md:h-8'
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
        className='h-11 text-destructive hover:text-destructive md:h-8'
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

export function toTaskLineItems(task: WorkshopTask): TaskLineItem[] {
  return (task.lineItems ?? []).map((item, index) => ({
    id: item.id ?? `tmp-${task.id}-${index}`,
    type: item.type,
    itemNo: item.itemNo,
    description: item.description,
    requestedText: item.requestedText ?? null,
    replacesItemNo: item.replacesItemNo,
    replacementListPrice: item.replacementListPrice,
    qty: item.qty,
    stagedQty: item.stagedQty,
    consumedQty: item.consumedQty,
    unit: item.unit,
    returnLocationId: item.returnLocationId,
    returnLocationLabel: item.returnLocationLabel,
    onOrderQty: item.onOrderQty,
    unitPrice: item.unitPrice,
    grossUnitPrice: item.grossUnitPrice,
    belowCost: item.belowCost,
    packageVersionId: item.packageVersionId,
    laborOperationId: item.laborOperationId,
    standardAw: item.standardAw ?? null,
    standardTimeSource: item.standardTimeSource ?? null,
    isFixedPrice: item.isFixedPrice,
    actualHours: item.actualHours ?? null,
    internalCostRate: item.internalCostRate ?? null,
    catalogItemId: item.catalogItemId ?? null,
    costBearer: item.costBearer,
    lineDiscountPercent: item.lineDiscountPercent,
    lineDiscountAmount: item.lineDiscountAmount,
    standardFeeId: item.standardFeeId,
    standardFeeAuto: item.standardFeeAuto,
    deductionReason: item.deductionReason,
    revenueAccountName: item.revenueAccountName,
    taxRate: item.taxRate,
    taxReason: item.taxReason,
    lineKind: item.lineKind,
    linkedLineId: item.linkedLineId,
    coreValueNet: item.coreValueNet,
    starterBattery: item.starterBattery,
    partExecutionStatus: item.partExecutionStatus ?? null,
    blocksCompletion: item.blocksCompletion === true,
  }))
}

type TaskRowDetailsProps = TaskRowActionsProps & {
  workshopOrderId: string
  laborContext: LaborResolveContext
  lineItems: TaskLineItem[]
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[], options?: { returnLocationId?: string }) => void
  onTaskMechanicNotesChange: (taskId: string, notes: string, knownValue?: string) => Promise<void> | void
}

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
  // The notes the open editor started from: a save over newer ones is refused (AUT-4382).
  const notesEditStart = useRef<string | undefined>(undefined)
  return (
    <div className='space-y-4 border-t px-3 py-4' data-testid={`task-details-${task.id}`}>
      <div className='flex flex-wrap items-center justify-end gap-3'>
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

      {task.has_pickerl_checklist ? (
        <WorkshopTaskInspectionChecklist
          orderId={workshopOrderId}
          taskId={task.id}
          readOnly={isLocked}
        />
      ) : null}

      <TaskCoreLinesContext.Provider value={lineItems}>
        <TaskLineItemEditor
          workshopOrderId={workshopOrderId}
          laborContext={laborContext}
          taskId={task.id}
          taskCostBearer={task.cost_bearer}
          lineItems={lineItems}
          readOnly={isLocked}
          onLineItemsChange={(items, options) => onTaskLineItemsChange(task.id, items, options)}
        />
      </TaskCoreLinesContext.Provider>
      <TaskLineItemsFooter
        workshopOrderId={workshopOrderId}
        taskId={task.id}
        vehicleId={laborContext.vehicleId}
        locked={isLocked}
        onAddDeduction={(line) => onTaskLineItemsChange(task.id, [...lineItems, line])}
      />

      <TaskLaborEntries orderId={workshopOrderId} taskId={task.id} taskTitle={task.title} />

      <TaskMandatoryControl workshopOrderId={workshopOrderId} task={task} readOnly={isLocked} />
      <TaskCostBearerControl workshopOrderId={workshopOrderId} task={task} readOnly={isLocked} />
      <TaskRecallPayerNote workshopOrderId={workshopOrderId} task={task} />

      <div className='space-y-2'>
        <div className='text-sm font-semibold'>{t('taskList.mechanicNotes')}</div>
        <InlineEdit
          mode='textarea'
          rows={4}
          placeholder={t('taskList.mechanicNotesPlaceholder')}
          value={task.mechanicNotes ?? ''}
          readOnly={isLocked}
          onEditStart={(notes) => {
            notesEditStart.current = notes
          }}
          onSave={(notes) => onTaskMechanicNotesChange(task.id, notes, notesEditStart.current)}
          emptyText={t('taskList.mechanicNotesEmpty')}
          ariaLabel={t('taskList.mechanicNotesAria')}
        />
      </div>
    </div>
  )
}
