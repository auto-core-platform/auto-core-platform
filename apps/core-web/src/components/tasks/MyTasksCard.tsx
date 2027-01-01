import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  useMyStaffTasks,
  useReadStaffTaskNotices,
  useStaffTaskNotices,
  type StaffTask,
  type StaffTaskFollowUp,
} from '@/api/staff-tasks'
import type { components } from '@/api/generated/openapi'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency, formatDate } from '@/lib/format'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { staffTaskLinkHref } from './task-links'
import { TaskCreateButtons } from './TaskCreateButtons'
import { formatTaskDue, StaffTaskList } from './StaffTaskList'
import { TaskQueryState } from './TaskQueryState'
import { useTaskRowActions } from './use-task-row-actions'
import type { StaffTaskRowContext } from '@/features/actions/staff-task-actions'

type CashItem = components['schemas']['StaffTaskCashItemDto']
type BillHold = components['schemas']['StaffTaskBillHoldDto']

const BUCKETS = ['OVERDUE', 'TODAY', 'LATER'] as const

function FollowUpRow({ entry }: { entry: StaffTaskFollowUp }) {
  const { t } = useTranslation('tasks')
  return (
    <li className="py-2 text-sm" data-testid="staff-task-follow-up">
      <span className="font-medium">{t('followUp')}</span>{' '}
      <span className="text-muted-foreground">{formatTaskDue(entry.follow_up_on, null)}</span>
      {entry.note ? <span className="break-words"> · {entry.note}</span> : null}
      {entry.link ? (
        <Link
          to={staffTaskLinkHref(entry.link.type, entry.link.id)}
          className="ml-2 inline-flex min-h-11 items-center underline"
        >
          {t(`links.${entry.link.type}`)} {entry.link.label}
        </Link>
      ) : null}
    </li>
  )
}

function Bucket({
  title,
  tasks,
  followUps,
  context,
}: {
  title: string
  tasks: StaffTask[]
  followUps: StaffTaskFollowUp[]
  context: StaffTaskRowContext
}) {
  if (tasks.length === 0 && followUps.length === 0) return null
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {tasks.length > 0 ? <StaffTaskList tasks={tasks} context={context} /> : null}
      {followUps.length > 0 ? (
        <ul className="divide-y divide-border">
          {followUps.map((entry) => (
            <FollowUpRow key={entry.id} entry={entry} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** AUT-4491: open points of closed register days, one line each, linking to the cash book. */
function CashItems({ items }: { items: CashItem[] }) {
  const { t } = useTranslation('tasks')
  if (items.length === 0) return null
  return (
    <ul className="divide-y divide-border" aria-label={t('cash.title')}>
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`}>
          <Link to={APP_ROUTE_PATHS.cashBook} className="flex min-h-11 items-center text-sm underline">
            {t(`cash.${item.kind}`, {
              register: item.register_name,
              number: item.closing_number,
              amount: formatCurrency(Number(item.amount)),
            })}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** AUT-4911: supplier bills whose "do not pay" mark ran out, one line each; accounting pays or holds them again. */
function BillHolds({ bills }: { bills: BillHold[] }) {
  const { t } = useTranslation('tasks')
  if (bills.length === 0) return null
  return (
    <ul className="divide-y divide-border" aria-label={t('billHold.title')}>
      {bills.map((bill) => (
        <li key={bill.id}>
          <Link to={`/purchase-bills/${bill.id}`} className="flex min-h-11 items-center text-sm underline">
            {t('billHold.line', {
              date: formatDate(bill.held_until),
              vendor: bill.vendor_name,
              number: bill.bill_number,
              amount: formatCurrency(Number(bill.open_amount)),
            })}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Showing the card is reading the notice: the nav badge clears, the rows keep their "Neu" mark until a reload. */
function useMarkNoticesSeen(tasks: StaffTask[] | undefined) {
  const { mutate } = useReadStaffTaskNotices()
  const newIds = tasks?.filter((task) => task.is_new).map((task) => task.id).join() ?? ''
  useEffect(() => {
    if (newIds) mutate()
  }, [newIds, mutate])
}

/** The badge polls, the list does not: a rising count means there is a task the list does not have yet. */
function useReloadOnNewNotice(reload: () => unknown) {
  const unread = useStaffTaskNotices(true).data?.unread
  const previous = useRef(unread)
  useEffect(() => {
    if (unread !== undefined && previous.current !== undefined && unread > previous.current) void reload()
    previous.current = unread
  }, [unread, reload])
}

function MyTasksContent() {
  const { t } = useTranslation('tasks')
  const { data, isError, refetch } = useMyStaffTasks(true)
  useMarkNoticesSeen(data?.tasks)
  useReloadOnNewNotice(refetch)
  const visible = useMemo(() => (data ? [...data.tasks, ...data.for_reassignment] : []), [data])
  const { context, dialogs } = useTaskRowActions(visible)
  const cashItems = data?.cash_items ?? []
  const billHolds = data?.bill_holds ?? []
  const isEmpty =
    data &&
    data.tasks.length + data.follow_ups.length + data.for_reassignment.length + cashItems.length + billHolds.length === 0
  return (
    <Card data-testid="my-tasks-card">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{t('myTitle')}</CardTitle>
        <TaskCreateButtons />
      </CardHeader>
      <CardContent className="space-y-3">
        {data ? null : <TaskQueryState isError={isError} onRetry={() => void refetch()} />}
        {isEmpty ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : null}
        <CashItems items={cashItems} />
        <BillHolds bills={billHolds} />
        {data
          ? BUCKETS.map((bucket) => (
              <Bucket
                key={bucket}
                context={context}
                title={t(`bucket.${bucket}`)}
                tasks={data.tasks.filter((task) => task.bucket === bucket)}
                followUps={data.follow_ups.filter((entry) => entry.bucket === bucket)}
              />
            ))
          : null}
        {data ? <Bucket title={t('forReassignment')} tasks={data.for_reassignment} followUps={[]} context={context} /> : null}
        {dialogs}
      </CardContent>
    </Card>
  )
}

/** "Meine Aufgaben" on the dashboard. */
export function MyTasksCard() {
  const access = useAccess()
  if (!can(access, 'task.read')) return null
  return (
    <LazyNamespaceContentGate namespaces={['tasks']}>
      <MyTasksContent />
    </LazyNamespaceContentGate>
  )
}
