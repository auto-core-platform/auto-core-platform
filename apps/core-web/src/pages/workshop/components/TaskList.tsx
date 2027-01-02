import { useUnsignedTaskIds } from '@/features/workshop/repair-order/use-order-repair-order'
import { ArrowDown, ArrowUp, ChevronRight, Pencil, Plus, Search, StickyNote } from 'lucide-react'
import { NEW_TASK_INPUT_ID } from '@/features/workshop/task-capture-anchor'
import { useMemo, useRef, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Checkbox } from '@/components/ui/checkbox'
import { LineGroupTable, type LineGroupColumn } from '@/components/document/LineGroupTable'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/status/StatusBadge'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { taskPartsState } from '@/features/workshop/task-part-count'
import { formatNumber } from '@/lib/format'
import { useNow } from '@/hooks/use-now'
import { actualHoursNow, HOURS_FORMAT, isClockRunning } from '@/features/workshop/clocked-time'
import { TaskClockedLine } from './TaskClockedLine'
import { formatCurrency } from '@/lib/utils'
import type { WorkshopInvoiceSummary, WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { efficiencyTone } from '@/components/status/tones'
import type { ReduceIssuedPartLineInput } from '@/api/workshop-part-lines'
import { CoreLineSettingsContext, LineTaxRatesContext, TaskCoreLinesContext } from '@/components/workshop/line-tax-rates-context'
import { LineEntriesProvider } from '@/components/workshop/LineEntriesProvider'
import { useLineEntries } from '@/components/workshop/line-entries-context'
import { OpenScansMark } from '@/components/workshop/PartScanList'
import { TaskLineItemEditor } from '@/components/workshop/TaskLineItemEditor'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import type { UiTaskLineItem } from '../hooks/useWorkshopTaskLineItems'
import { serviceDateOf, type LaborResolveContext } from '@/components/workshop/labor-resolution'
import { TaskLineItemsSavingStatus } from '@/components/workshop/TaskLineItemsSavingStatus'
import { TaskPackagePicker } from '@/components/workshop/TaskPackagePicker'
import { DeductionDialog } from '@/components/workshop/DeductionDialog'
import { TASK_FACT_LABEL, TASK_TOOL } from '@/components/workshop/task-detail-look'
import { DocumentMoreMenu, menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { TaskLaborEntries } from '@/components/workshop/TaskLaborEntries'
import { TaskMandatoryControl } from '@/components/workshop/TaskMandatoryControl'
import { useFinanceSettings } from '@/api/useFinance'
import { invoiceOfBilledTask, otherCostBearers } from './cost-bearer-view'
import { BilledTaskNote } from './BilledTaskNote'
import { TaskCostBearerControl } from '@/components/workshop/TaskCostBearerControl'
import { TaskFindingNote } from '@/components/workshop/TaskFindingNote'
import { TaskRecallPayerNote } from '@/components/workshop/TaskRecallPayerNote'
import { TaskCostBearerPaletteActions } from '@/components/workshop/TaskCostBearerPaletteActions'
import { TaskMechanicControl } from '@/components/workshop/TaskMechanicControl'
import { TaskMechanicPaletteActions } from '@/components/workshop/TaskMechanicPaletteActions'
import { TaskOrderPaletteActions } from '@/components/workshop/TaskOrderPaletteActions'
import { TaskTitleEditor } from '@/components/workshop/TaskTitleEditor'
import { useChangeTaskOrder } from '@/components/workshop/use-change-task-order'
import { ENTITY_ACTION_IDS, findEntityActionById } from '@/features/actions/entity-action'
import {
  sanitizeActionIdSegment,
  WORKSHOP_TASK_STATUSES,
} from '@/features/actions/work-order-row-actions'
import type { TaskTotals } from '../hooks/useWorkshopCalculations'
import { revealOpenScan } from '../hooks/revealTaskRow'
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
  onTaskStatusChange: (taskId: string, status: WorkshopTaskStatus) => void
  onExpandedTaskIdChange: (taskId: string | null) => void
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[], options?: { returnLocationId?: string }) => void
  /** Changes the lines a task has at this moment; false when they could not be saved. */
  onUpdateTaskLines: (
    taskId: string,
    update: (lineItems: WorkshopTask['lineItems']) => TaskLineItem[],
  ) => Promise<boolean>
  /** Lowers the quantity of an issued part and returns the difference (AUT-4827). */
  onReduceIssued?: (taskId: string, input: ReduceIssuedPartLineInput) => Promise<void>
  onTaskMechanicNotesChange: (taskId: string, notes: string, knownValue?: string) => Promise<void> | void
  onTaskDelete: (taskId: string) => void
  canDeleteTask: boolean
  isDeletingTask: boolean
  /** `knownValue` is the text the edit started from (AUT-4018). */
  onSaveReportedIssue: (value: string, knownValue?: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
  /** Main column content below the repair tasks (e.g. waiting tasks). */
  afterTasks?: React.ReactNode
  onOpenFitmentSearch?: (taskId: string) => void
  actionBinding: WorkOrderDetailActionBinding
  /** The new-task field, focused when Cmd+K runs the add-task action. */
  newTaskInputRef?: React.Ref<HTMLInputElement>
}

/** Main column of the order: what the customer wants, then the tasks. */
export function TaskList({
  onSaveReportedIssue,
  onSavePriority,
  onTaskStatusChange,
  onExpandedTaskIdChange,
  onTaskLineItemsChange,
  onUpdateTaskLines,
  onReduceIssued,
  onTaskMechanicNotesChange,
  onTaskDelete,
  onOpenFitmentSearch,
  afterTasks,
  ...sections
}: TaskListProps) {
  const { order, tasks, isLocked } = sections
  /** Tasks that can still change: what an issued invoice bills cannot. */
  const openTasks = useMemo(() => tasks.filter((task) => !invoiceOfBilledTask(order, task)), [order, tasks])
  const actions = {
    onTaskStatusChange,
    onExpandedTaskIdChange,
    onTaskLineItemsChange,
    onReduceIssued,
    onTaskMechanicNotesChange,
    onTaskDelete,
    onOpenFitmentSearch,
  }
  return (
    <>
      <TaskCostBearerPaletteActions
        workshopOrderId={sections.order.id}
        orderLabel={sections.order.order_number ?? sections.order.id}
        tasks={openTasks}
        readOnly={isLocked}
      />
      <TaskMechanicPaletteActions order={sections.order} tasks={sections.tasks} />
      <TaskOrderPaletteActions order={sections.order} tasks={sections.tasks} readOnly={sections.isLocked} />
      <ReportedIssueLine
        order={sections.order}
        isLocked={sections.isLocked}
        onSave={onSaveReportedIssue}
        onSavePriority={onSavePriority}
      />
      <LineTaxRatesContext.Provider value={sections.order.allowedTaxRates}>
        <CoreLineSettingsContext.Provider value={sections.order.coreLineSettings}>
          <LineEntriesProvider
            workshopOrderId={sections.order.id}
            laborContext={laborContextOf(sections.order)}
            tasks={sections.tasks}
            isLocked={(taskId) => isLocked || !openTasks.some((task) => task.id === taskId)}
            updateLines={(taskId, update) => onUpdateTaskLines(taskId, (lineItems) => update(toTaskLineItems({ id: taskId, lineItems })))}
            showScans={(taskId) => {
              onExpandedTaskIdChange(taskId)
              revealOpenScan(taskId)
            }}
          >
            <RepairTasksCard {...sections} actions={actions} />
          </LineEntriesProvider>
        </CoreLineSettingsContext.Provider>
      </LineTaxRatesContext.Provider>
      {afterTasks}
    </>
  )
}

type TaskRowActions = Pick<
  TaskListProps,
  | 'onTaskStatusChange'
  | 'onExpandedTaskIdChange'
  | 'onTaskLineItemsChange'
  | 'onReduceIssued'
  | 'onTaskMechanicNotesChange'
  | 'onTaskDelete'
  | 'onOpenFitmentSearch'
>

type RepairTasksCardProps = Omit<
  TaskListProps,
  'onSaveReportedIssue' | 'onSavePriority' | 'afterTasks' | 'onUpdateTaskLines' | keyof TaskRowActions
> & { actions: TaskRowActions }

function laborContextOf(order: WorkshopOrder): LaborResolveContext {
  return {
    vehicleId: order.vehicle_id,
    customerId: order.customer_id,
    billToCustomerId: order.bill_to_customer_id,
    date: serviceDateOf(order.scheduled_start_at ?? order.scheduledStartAt),
  }
}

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
  const laborContext = laborContextOf(order)
  const totalsOf = (task: WorkshopTask) => rawTaskTotals.get(task.id) ?? EMPTY_TASK_TOTALS

  const unsafeTasks = new Set((order.openSafetyDefects ?? []).map((defect) => defect.workshop_task_id))

  const unsignedTasks = useUnsignedTaskIds(order.id)

  // Compact below 54rem so that the name keeps 15rem. The sum of the fixed widths sets the switch point in LineGroupTable.
  const columns: LineGroupColumn<WorkshopTask>[] = [
    {
      id: 'task',
      header: t('taskList.columns.task'),
      mobileArea: 'title',
      cell: (task, state) => (
        <div className='min-w-0'>
          <TaskTitleCell
            orderId={order.id}
            readOnly={isLocked || invoiceOfBilledTask(order, task) !== null}
            task={task}
            unsafe={unsafeTasks.has(task.id)}
            unsigned={unsignedTasks.has(task.id)}
            expanded={state.expanded}
            detailId={state.detailId}
            onToggleExpanded={state.toggle}
          />
          <TaskClockedLine task={task} />
        </div>
      ),
    },
    {
      id: 'who',
      header: t('taskList.columns.who'),
      className: 'w-32 @min-[54rem]/lines:w-40',
      cell: (task) => <TaskMechanicControl order={order} task={task} />,
    },
    {
      id: 'hours',
      header: t('taskList.columns.hoursShort'),
      align: 'end',
      className: 'w-25 @min-[54rem]/lines:w-26',
      cell: (task) => <TaskHoursCell task={task} totals={totalsOf(task)} />,
    },
    {
      id: 'parts',
      header: t('taskList.columns.parts'),
      className: 'w-26',
      cell: (task) => <TaskPartsCell task={task} />,
    },
    {
      id: 'status',
      header: t('taskList.columns.status'),
      mobileArea: 'badge',
      className: 'w-38 whitespace-nowrap',
      cell: (task) => <TaskStatusPicker task={task} readOnly={isLocked} onChange={actions.onTaskStatusChange} />,
    },
    {
      id: 'net',
      header: t('taskList.columns.net'),
      align: 'end',
      mobileArea: 'amount',
      className: 'w-26',
      cell: (task) => (
        <span className='whitespace-nowrap font-semibold tabular-nums' data-testid={`task-net-${task.id}`}>
          {formatCurrency(totalsOf(task).total)}
        </span>
      ),
    },
  ]

  return (
    <section aria-label={t('taskList.repairTasks')} className='rounded-xl border bg-card shadow-xs'>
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
              taskIds={tasks.map((candidate) => candidate.id)}
              workshopOrderId={order.id}
              laborContext={laborContext}
              lineItems={toTaskLineItems(task)}
              isLocked={isLocked}
              billedBy={isLocked ? null : invoiceOfBilledTask(order, task)}
              onTaskLineItemsChange={actions.onTaskLineItemsChange}
              onReduceIssued={actions.onReduceIssued}
              onTaskMechanicNotesChange={actions.onTaskMechanicNotesChange}
              onOpenFitmentSearch={actions.onOpenFitmentSearch}
              onTaskDelete={actions.onTaskDelete}
              canDeleteTask={canDeleteTask}
              isDeletingTask={isDeletingTask}
              actionBinding={actionBinding}
            />
          )}
        />
      {!isLocked && (
        <div className='flex flex-col gap-1 rounded-b-xl border-t bg-muted/40 px-3 py-1.5'>
          <TaskQuickAddForm
            newTaskTitle={newTaskTitle}
            isAddingTask={isAddingTask}
            onNewTaskTitleChange={onNewTaskTitleChange}
            onAddTask={onAddTask}
            actionBinding={actionBinding}
            inputRef={newTaskInputRef}
            option={pickerlOption && <PickerlTaskCheckbox option={pickerlOption} disabled={isAddingTask} />}
          />
        </div>
      )}
    </section>
  )
}

/** The expand toggle with the task title: the first column of the task table. */
function TaskTitleCell({
  orderId,
  readOnly,
  task,
  unsafe,
  unsigned,
  expanded,
  detailId,
  onToggleExpanded,
}: {
  orderId: string
  readOnly: boolean
  task: WorkshopTask
  /** An open safety defect belongs to this task. */
  unsafe: boolean
  /** Added after the customer signed the repair order (AUT-4909). */
  unsigned: boolean
  expanded: boolean
  detailId: string
  onToggleExpanded: () => void
}) {
  const { t } = useTranslation('workshop')
  const [renaming, setRenaming] = useState(false)
  if (renaming) return <TaskTitleEditor orderId={orderId} task={task} onClose={() => setRenaming(false)} />
  return (
    <div className='flex min-w-0 items-center'>
      <button
        type='button'
        data-row-toggle=''
        className='group/title flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-left focus-visible:outline-none max-md:min-h-11 pointer-coarse:min-h-11'
        aria-expanded={expanded}
        aria-controls={expanded ? detailId : undefined}
        onClick={onToggleExpanded}
      >
        <ChevronRight
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', expanded && 'rotate-90')}
          aria-hidden='true'
        />
        {/* The keyboard focus is a line below the title: a frame around it looked like a text field. */}
        <span className='min-w-0 break-words text-sm font-medium decoration-ring decoration-2 underline-offset-4 group-focus-visible/title:underline'>
          {task.title}{' '}
          {expanded ? null : <OpenScansMark taskId={task.id} />}{' '}
          {unsafe ? <Badge variant='destructive' className='whitespace-nowrap align-middle'>{t('taskList.safetyDefect')}</Badge> : null}{' '}
          <TaskPayerMark task={task} />{' '}
          {unsigned ? <Badge variant='outline' className='whitespace-nowrap align-middle'>{t('repairOrder.taskNotSigned')}</Badge> : null}{' '}
          <TaskNoteMark notes={task.mechanicNotes} />
        </span>
      </button>
      {expanded && !readOnly ? (
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-8 shrink-0 max-md:size-11 pointer-coarse:size-11'
          aria-label={t('taskList.titleEdit')}
          title={t('taskList.titleEdit')}
          data-action-exempt='ui-state'
          onClick={() => setRenaming(true)}
        >
          <Pencil className='size-3.5 text-muted-foreground' aria-hidden='true' />
        </Button>
      ) : null}
    </div>
  )
}

/** Who pays a task that is not for the customer: the amounts at the bottom leave it out. */
function TaskPayerMark({ task }: { task: WorkshopTask }) {
  const { t } = useTranslation('enums')
  const split = useFinanceSettings().data?.split_invoicing_enabled === true
  if (!split) return null
  return otherCostBearers(task).map((bearer) => (
    <Badge key={bearer} variant='secondary' className='mr-1 whitespace-nowrap align-middle'>{t(`costBearer.${bearer}`)}</Badge>
  ))
}

/** AUT-4463: the row says that the mechanic wrote a note, without opening the task. */
function TaskNoteMark({ notes }: { notes: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!notes?.trim()) return null
  return (
    <Badge variant='outline' className='px-1.5 align-middle' title={t('taskList.hasMechanicNote')}>
      <StickyNote className='h-3 w-3' aria-hidden='true' />
      <span className='sr-only'>{t('taskList.hasMechanicNote')}</span>
    </Badge>
  )
}

/** Worked and planned hours; marked once the planned time is exceeded. */
function TaskHoursCell({ task, totals: { laborStandardHours: standard } }: { task: WorkshopTask; totals: TaskTotals }) {
  const { t } = useTranslation('workshop')
  const actual = actualHoursNow(task, useNow(isClockRunning(task)))
  if (!(standard > 0) && !(actual > 0)) return <span data-nothing='' aria-label={t('taskList.noHours')}>–</span>
  const hours = { actual: formatNumber(actual, HOURS_FORMAT), standard: formatNumber(standard, HOURS_FORMAT) }
  const over = standard > 0 && actual > standard
  return (
    <span
      className={cn('whitespace-nowrap tabular-nums', over && '-mr-1.5 inline-block rounded-md border px-1.5', over && efficiencyTone.low)}
      title={over ? t('taskList.hoursOver', hours) : undefined}
    >
      <span className='font-medium'>{hours.actual}</span>
      <span className={cn(!over && 'text-muted-foreground')}> / {standard > 0 ? hours.standard : '–'}</span>
    </span>
  )
}

const PARTS_LOOK = {
  open: { dot: 'bg-warning', text: 'font-medium text-warning' },
  ordered: { dot: 'bg-info', text: 'text-info' },
  ready: { dot: 'bg-success', text: '' },
  used: { dot: 'bg-success', text: '' },
  untracked: { dot: 'bg-muted-foreground', text: '' },
} as const

/** How many parts and where they stand; a number alone would say nothing. */
function TaskPartsCell({ task }: { task: WorkshopTask }) {
  const { t } = useTranslation('workshop')
  const supply = usePartSupplyState()
  const { total, open, state } = taskPartsState(task, (id) => (supply?.lines.get(id)?.orders.length ?? 0) > 0)
  if (total === 0) return <span data-nothing='' aria-label={t('taskList.noParts')}>–</span>
  const look = PARTS_LOOK[state]
  return (
    <span
      title={open > 0 ? t('orderPage.side.partsOpen', { open, total }) : undefined}
      className={cn('inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums', look.text)}
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', look.dot)} aria-hidden='true' />
      {t(`taskList.partsState.${state}`, { count: open > 0 ? open : total })}
    </span>
  )
}

interface ReportedIssueProps {
  order: WorkshopOrderWithLegacyReportedIssue
  isLocked: boolean
  onSave: (value: string, knownValue?: string) => void
  onSavePriority: (value: WorkshopOrder['priority']) => void
}

const DEFAULT_PRIORITY = 'NORMAL'

/** What the customer wants and how urgent it is, in one line as long as the text is short. */
function ReportedIssueLine({ order, isLocked, onSave, onSavePriority }: ReportedIssueProps) {
  const { t } = useTranslation('workshop')
  const knownIssue = useRef<string>(undefined)
  const priority = order.priority ?? DEFAULT_PRIORITY
  const issue = order.reportedIssue || order.reported_issue || ''
  const isUrgent = priority !== DEFAULT_PRIORITY
  if (isLocked && !issue && !isUrgent) return null

  return (
    <section
      aria-label={t('taskList.reportedIssue')}
      className='flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-4 py-1 text-sm md:flex-nowrap'
    >
      <h2 className='shrink-0 text-muted-foreground'>{t('taskList.reportedIssue')}</h2>
      <div className='min-w-0 flex-1 max-md:order-last max-md:basis-full'>
        <InlineEdit
          mode='textarea'
          rows={4}
          placeholder={t('taskList.reportedIssuePlaceholder')}
          value={issue}
          readOnly={isLocked}
          saveOnLeave
          onEditStart={(value) => (knownIssue.current = value)}
          onSave={(value) => onSave(value, knownIssue.current)}
          emptyText={t('taskList.reportedIssueEmpty')}
          ariaLabel={t('taskList.reportedIssueAria')}
          className='flex min-h-9 items-center max-md:min-h-11 pointer-coarse:min-h-11'
        />
      </div>
      {isLocked && isUrgent ? <span className='shrink-0 font-medium text-warning'>{t(`taskList.priority.${priority}`)}</span> : null}
      {isLocked ? null : <Select
        value={priority}
        onValueChange={(value) => onSavePriority(value as NonNullable<WorkshopOrder['priority']>)}
      >
        <SelectTrigger
          aria-label={t('taskList.priorityAria')}
          className={cn(
            'h-8 w-auto shrink-0 gap-1 border-transparent bg-transparent shadow-none hover:border-input max-md:ml-auto max-md:h-11 pointer-coarse:h-11',
            isUrgent && 'font-medium text-warning',
          )}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='NORMAL'>{t('taskList.priority.NORMAL')}</SelectItem>
          <SelectItem value='HIGH'>{t('taskList.priority.HIGH')}</SelectItem>
          <SelectItem value='URGENT'>{t('taskList.priority.URGENT')}</SelectItem>
        </SelectContent>
      </Select>}
    </section>
  )
}

/** AUT-3204: the new task is the §57a inspection with its checklist. */
function PickerlTaskCheckbox({ option, disabled }: { option: PickerlTaskOption; disabled: boolean }) {
  const { t } = useTranslation('workshop')

  return (
    <label className='flex min-h-11 shrink-0 sm:min-h-8 items-center gap-2 text-sm'>
      <Checkbox
        checked={option.checked}
        disabled={disabled}
        onCheckedChange={(checked) => option.onChange(checked === true)}
      />
      {t('taskList.pickerlOption')}
    </label>
  )
}

interface TaskQuickAddFormProps {
  newTaskTitle: string
  isAddingTask: boolean
  onNewTaskTitleChange: (value: string) => void
  onAddTask: () => void
  actionBinding: WorkOrderDetailActionBinding
  inputRef?: React.Ref<HTMLInputElement>
  /** Choice for the new task, e.g. §57a. */
  option?: React.ReactNode
}

function TaskQuickAddForm({
  newTaskTitle,
  isAddingTask,
  onNewTaskTitleChange,
  onAddTask,
  actionBinding,
  inputRef,
  option,
}: TaskQuickAddFormProps) {
  const { t } = useTranslation('workshop')

  return (
    <div className='flex w-full flex-wrap items-center gap-x-3 gap-y-1'>
      <Plus className='size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
      <Input
        ref={inputRef}
        id={NEW_TASK_INPUT_ID}
        value={newTaskTitle}
        onChange={(e) => onNewTaskTitleChange(e.target.value)}
        enterKeyHint='send'
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
            e.preventDefault()
            if (!isAddingTask) {
              onAddTask()
            }
          }
        }}
        placeholder={t('taskList.newTaskPlaceholder')}
        aria-label={t('taskList.newTaskLabel')}
        aria-required={true}
        className='-ml-2 h-11 min-w-40 flex-1 border-transparent bg-transparent px-2 shadow-none hover:border-input focus-visible:bg-card sm:h-9 dark:bg-transparent'
      />
      {option}
      {/* Without a title there is nothing to add, so no dead button. */}
      {newTaskTitle.trim() === '' ? null : (
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={ENTITY_ACTION_IDS.workOrderAddTask}
          page={{ addTask: onAddTask }}
          whenUnavailable='disable'
          variant='outline'
          size='sm'
          className='h-11 shrink-0 sm:h-9'
          disabled={isAddingTask}
          showIcon={false}
          label={t('taskList.addTask')}
        />
      )}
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

/** AUT-4061: "Nach oben" and "Nach unten" of one task. */
function useTaskMoveEntries(orderId: string, taskId: string, taskIds: string[]): MenuEntry[] {
  const { t } = useTranslation('workshop')
  const { move, isPending } = useChangeTaskOrder(orderId, taskIds)
  if (taskIds.length < 2) return []
  const index = taskIds.indexOf(taskId)
  return (['up', 'down'] as const).map((direction) => ({
    id: `task-move-${direction}-${taskId}`,
    label: t(direction === 'up' ? 'taskList.moveTaskUp' : 'taskList.moveTaskDown'),
    icon: direction === 'up' ? ArrowUp : ArrowDown,
    disabled: isPending || index === (direction === 'up' ? 0 : taskIds.length - 1),
    danger: false,
    run: () => void move(taskId, direction),
  }))
}

/** "⋯" of an expanded task: moving and deleting it, the same entries Cmd+K offers per task. */
function TaskMoreMenu({ task, taskIds, workshopOrderId, isLocked, onTaskDelete, canDeleteTask, isDeletingTask, actionBinding }: TaskRowActionsProps & { taskIds: string[]; workshopOrderId: string }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const moves = useTaskMoveEntries(workshopOrderId, task.id, taskIds)
  const { definitions, record, access } = actionBinding
  const context = { navigate, page: { requestDeleteTask: onTaskDelete } }
  const remove = findEntityActionById(definitions, `${ENTITY_ACTION_IDS.workOrderDeleteTask}.${sanitizeActionIdSegment(task.id)}`, record, context)
  if (isLocked) return null
  const entries = remove ? menuEntry(remove, record, context, access, { disabled: isDeletingTask || !canDeleteTask, danger: true }) : []
  // Not locked, so an issued invoice is what keeps the task.
  const note = canDeleteTask ? null : t('taskList.deleteTaskInvoiced')
  return (
    <DocumentMoreMenu
      entries={[...moves, ...entries.map((entry) => ({ ...entry, label: t('taskList.deleteTask'), note }))]}
      label={t('taskList.taskMenu', { title: task.title })}
      triggerClassName={cn(TASK_TOOL, 'px-2')}
    />
  )
}

/** Below the entry line, quiet: parts that fit, a package, a deduction, and what is needed now and then. */
function TaskTools({ vehicleId, onAddDeduction, onOpenEntry, ...props }: TaskRowActionsProps & { onOpenEntry?: () => void; taskIds: string[]; vehicleId?: string | null; onAddDeduction: (line: TaskLineItem) => void; workshopOrderId: string }) {
  const { t } = useTranslation('workshop')
  const { task, isLocked, onOpenFitmentSearch, actionBinding, workshopOrderId } = props
  if (onOpenEntry) {
    return (
      <>
        <Button type='button' variant='ghost' size='sm' className={TASK_TOOL} data-line-entry='' data-action-exempt='ui-state' onClick={onOpenEntry}>
          <Plus className='size-4' aria-hidden='true' />
          {t('taskLineEditor.addLine')}
        </Button>
        <TaskMoreMenu {...props} />
        <TaskLineItemsSavingStatus taskId={task.id} />
      </>
    )
  }
  return (
    <>
      {!isLocked && onOpenFitmentSearch && (
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={`${ENTITY_ACTION_IDS.workOrderFitmentSearch}.${sanitizeActionIdSegment(task.id)}`}
          page={{ openFitmentSearch: onOpenFitmentSearch }}
          variant='ghost'
          size='sm'
          className={TASK_TOOL}
          data-testid='open-fitment-search-button'
          icon={Search}
          iconClassName='mr-0 max-sm:hidden'
          label={t('taskList.tools.parts')}
        />
      )}
      <TaskPackagePicker workshopOrderId={workshopOrderId} taskId={task.id} vehicleId={vehicleId} disabled={isLocked} />
      {!isLocked && <DeductionDialog taskId={task.id} onAdd={onAddDeduction} />}
      <TaskMoreMenu {...props} />
      <TaskLineItemsSavingStatus taskId={task.id} />
    </>
  )
}

/** What the mechanic wrote, beside payer and clocked time. */
function MechanicNotes({ task, isLocked, onSave }: { task: WorkshopTask; isLocked: boolean; onSave: TaskListProps['onTaskMechanicNotesChange'] }) {
  const { t } = useTranslation('workshop')
  // The notes the open editor started from: a save over newer ones is refused (AUT-4382).
  const editStart = useRef<string | undefined>(undefined)
  if (isLocked && !task.mechanicNotes) return null
  return (
    <div className={cn('flex items-start gap-2', task.mechanicNotes ? 'basis-full max-md:flex-col max-md:items-stretch max-md:gap-0' : 'min-w-56 flex-1')}>
      <span className={TASK_FACT_LABEL}>{t('taskList.mechanicNotes')}</span>
      <div className='min-w-0 flex-1'>
        <InlineEdit
          mode='textarea'
          rows={3}
          placeholder={t('taskList.mechanicNotesPlaceholder')}
          value={task.mechanicNotes ?? ''}
          readOnly={isLocked}
          onEditStart={(notes) => {
            editStart.current = notes
          }}
          onSave={(notes) => onSave(task.id, notes, editStart.current)}
          emptyText={t('taskList.mechanicNotesEmpty')}
          ariaLabel={t('taskList.mechanicNotesAria')}
          className='flex min-h-8 items-center max-md:min-h-11 pointer-coarse:min-h-11'
        />
      </div>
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

export function toTaskLineItems(task: Pick<WorkshopTask, 'id'> & { lineItems?: UiTaskLineItem[] }): TaskLineItem[] {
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
    isFreeOfCharge: item.isFreeOfCharge,
    fitmentNotes: item.fitmentNotes,
    fitmentConfirmedAt: item.fitmentConfirmedAt,
    actualHours: item.actualHours ?? null,
    internalCostRate: item.internalCostRate ?? null,
    catalogItemId: item.catalogItemId ?? null,
    costBearer: item.costBearer,
    customerSharePct: item.customerSharePct,
    bearerEdited: item.bearerEdited,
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
  /** The issued invoice that bills this task: its lines and payer are fixed, notes and clocked times are not. */
  billedBy: WorkshopInvoiceSummary | null
  workshopOrderId: string
  taskIds: string[]
  laborContext: LaborResolveContext
  lineItems: TaskLineItem[]
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[], options?: { returnLocationId?: string }) => void
  onReduceIssued: TaskListProps['onReduceIssued']
  onTaskMechanicNotesChange: (taskId: string, notes: string, knownValue?: string) => Promise<void> | void
}

/**
 * A finished task rarely takes another line: opened as finished, its entry field waits behind "+ Position hinzufügen",
 * except for a scan or once the task is open again. A field that is on the screen stays, so finishing the task loses no text.
 */
function useLateEntry(task: WorkshopTask, isLocked: boolean) {
  const [opened, setOpened] = useState(task.status !== 'DONE')
  const scanned = useLineEntries().scans.some((scan) => scan.taskId === task.id)
  if (!opened && (scanned || task.status !== 'DONE')) setOpened(true)
  const open = () => {
    setOpened(true)
    revealOpenScan(task.id)
  }
  return { closed: !isLocked && !opened && !scanned, open }
}

function TaskRowDetails({
  task,
  taskIds,
  workshopOrderId,
  laborContext,
  lineItems,
  isLocked: orderLocked,
  billedBy,
  onTaskLineItemsChange,
  onReduceIssued,
  onTaskMechanicNotesChange,
  onOpenFitmentSearch,
  onTaskDelete,
  canDeleteTask,
  isDeletingTask,
  actionBinding,
}: TaskRowDetailsProps) {
  const isLocked = orderLocked || billedBy !== null
  const entry = useLateEntry(task, isLocked)
  const rowActions = { task, isLocked, onOpenFitmentSearch, onTaskDelete, canDeleteTask, isDeletingTask, actionBinding }
  return (
    <div className='space-y-2.5 border-t border-l-2 border-l-primary/40 bg-muted/60 p-3 @min-[51.75rem]/lines:pl-6' data-testid={`task-details-${task.id}`}>
      {task.has_pickerl_checklist ? (
        <WorkshopTaskInspectionChecklist
          orderId={workshopOrderId}
          taskId={task.id}
          readOnly={orderLocked}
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
          taskDone={task.status === 'DONE'}
          entryClosed={entry.closed}
          onLineItemsChange={(items, options) => onTaskLineItemsChange(task.id, items, options)}
          onReduceIssued={onReduceIssued && ((input) => onReduceIssued(task.id, input))}
          tools={billedBy ? <BilledTaskNote invoice={billedBy} /> : (
            <TaskTools
              {...rowActions}
              onOpenEntry={entry.closed ? entry.open : undefined}
              taskIds={taskIds}
              workshopOrderId={workshopOrderId}
              vehicleId={laborContext.vehicleId}
              onAddDeduction={(line) => onTaskLineItemsChange(task.id, [...lineItems, line])}
            />
          )}
        />
      </TaskCoreLinesContext.Provider>

      <div className='flex flex-wrap items-start gap-x-6 gap-y-1 text-sm empty:hidden'>
        <TaskMandatoryControl workshopOrderId={workshopOrderId} task={task} readOnly={isLocked} />
        <TaskCostBearerControl workshopOrderId={workshopOrderId} task={task} readOnly={isLocked} />
        <TaskLaborEntries orderId={workshopOrderId} taskId={task.id} taskTitle={task.title} />
        <MechanicNotes task={task} isLocked={orderLocked} onSave={onTaskMechanicNotesChange} />
      </div>
      <TaskRecallPayerNote workshopOrderId={workshopOrderId} task={task} />
      <TaskFindingNote workshopOrderId={workshopOrderId} task={task} />
    </div>
  )
}
