import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { formatCustomerValue } from '@/components/customers/customer-values'
import {
  AlertTriangle,
  Car,
  FileText,
  History,
  ListTodo,
  Mail,
  MailWarning,
  Phone,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  StickyNote,
  Wrench,
} from 'lucide-react'
import { can } from '@/access/access'
import { canReadCustomerNotes } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import {
  customerKeys,
  useCustomerActivity,
  type CustomerActivityItem,
  type CustomerActivityType,
} from '@/api/customers'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { InfiniteListRefreshNotice } from '@/components/list/InfiniteListRefreshNotice'
import { StatusBadge } from '@/components/status/StatusBadge'
import { statusClassMap } from '@/components/status/status-class-map'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { formatStatusLabel, translateEnumWithGenericFallback } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  ACTIVITY_FILTER_CHIPS,
  buildActivitySummaryParts,
  dunningSummaryParts,
  isChipSelected,
  parseActivityTypesParam,
  toggleActivityChip,
} from './customer-activity-model'
import { ContactSummaryText } from './ContactSummaryText'
import { AUDIT_FIELD_LABEL_KEYS, auditChangedFieldNames, hasVisibleChange } from './customer-activity-fields'
import { creditNoteStatusLabel } from '@/pages/finance/credit-note-status-label'

const ACTIVITY_TYPE_KEYS = {
  workshop_order: 'activity.types.workshop_order',
  sales_order: 'activity.types.sales_order',
  invoice: 'activity.types.invoice',
  credit_note: 'activity.types.credit_note',
  email: 'activity.types.email',
  consent: 'activity.types.consent',
  vehicle_notice: 'activity.types.vehicle_notice',
  loaner_booking: 'activity.types.loaner_booking',
  customer_note: 'activity.types.customer_note',
  task: 'activity.types.task',
  dunning_notice: 'activity.types.dunning_notice',
  audit: 'activity.types.audit',
  pickerl_contact: 'activity.types.pickerl_contact',
  warranty_follow_up: 'activity.types.warranty_follow_up',
} as const satisfies Record<CustomerActivityType, string>

const ACTIVITY_FILTER_KEYS = {
  orders: 'activity.filters.orders',
  invoices: 'activity.filters.invoices',
  emails: 'activity.filters.emails',
  consents: 'activity.filters.consents',
  vehicleNotices: 'activity.filters.vehicleNotices',
  loanerBookings: 'activity.filters.loanerBookings',
  notes: 'activity.filters.notes',
  tasks: 'activity.filters.tasks',
  dunning: 'activity.filters.dunning',
  audit: 'activity.filters.audit',
  contacts: 'activity.filters.contacts',
} as const

const TYPE_ICONS: Record<CustomerActivityType, typeof Wrench> = {
  workshop_order: Wrench,
  sales_order: ShoppingBag,
  invoice: Receipt,
  credit_note: FileText,
  email: Mail,
  consent: ShieldCheck,
  vehicle_notice: AlertTriangle,
  loaner_booking: Car,
  customer_note: StickyNote,
  task: ListTodo,
  dunning_notice: MailWarning,
  audit: History,
  pickerl_contact: Phone,
  warranty_follow_up: Phone,
}

function ActivityStatusBadge({ type, status }: { type: CustomerActivityItem['type']; status: unknown }) {
  const { t } = useTranslation('finance')
  useTranslation('enums')
  if (typeof status !== 'string' || status.length === 0) {
    return null
  }
  const creditLabel = type === 'credit_note' ? creditNoteStatusLabel(t, status) : undefined
  if (creditLabel !== undefined || Object.hasOwn(statusClassMap, status)) {
    return <StatusBadge status={status} label={creditLabel} />
  }
  return <Badge variant='outline'>{formatStatusLabel(status)}</Badge>
}

type ValueChanges = Partial<Record<string, { from: unknown; to: unknown }>>

/** The changed fields of an audit entry; with old and new value where the history holds them (AUT-4447). */
function auditSummaryParts(summary: Record<string, unknown>, t: TFunction<'customers'>, language: string): string[] {
  const values = (summary.values ?? {}) as ValueChanges
  return auditChangedFieldNames(summary).map((field) => {
    const label = t(AUDIT_FIELD_LABEL_KEYS[field])
    const change = values[field]
    if (!change) return label
    return t('activity.valueChange', {
      field: label,
      from: formatCustomerValue(field, change.from, t, language),
      to: formatCustomerValue(field, change.to, t, language),
    })
  })
}

const isContactItem = (item: CustomerActivityItem) =>
  item.type === 'pickerl_contact' || item.type === 'warranty_follow_up'

function ActivitySummaryText({ item }: { item: CustomerActivityItem }) {
  if (isContactItem(item)) return <ContactSummaryText summary={item.summary} />
  return <GenericSummaryText item={item} />
}

function GenericSummaryText({ item }: { item: CustomerActivityItem }) {
  const { t, i18n } = useInspectionTranslation('customers')
  useTranslation('enums')
  const dunningParts =
    item.type === 'dunning_notice'
      ? dunningSummaryParts(
          item.summary,
          (level) => (level === 0 ? t('activity.dunningReminder') : t('activity.dunningLevel', { level })),
          (channel) => translateEnumWithGenericFallback('dunningSendChannel', channel),
        )
      : []
  const ownParts =
    item.type === 'audit'
      ? auditSummaryParts(item.summary, t, i18n.language)
      : buildActivitySummaryParts(
          item.summary,
          formatCurrency,
          (templateId) => translateEnumWithGenericFallback('emailTemplate', templateId),
        )
  const parts = [...dunningParts, ...ownParts]
  if (parts.length === 0) {
    return null
  }
  return <p className='break-words text-xs text-muted-foreground'>{parts.join(' · ')}</p>
}

function formatConsentTitle(item: CustomerActivityItem): string {
  const purpose = item.summary.purpose
  const channel = item.summary.channel
  if (typeof purpose !== 'string' || purpose.length === 0) {
    return item.title
  }
  const purposeLabel = translateEnumWithGenericFallback('consentPurpose', purpose)
  if (typeof channel === 'string' && channel.length > 0) {
    return `${purposeLabel} (${translateEnumWithGenericFallback('consentChannel', channel)})`
  }
  return purposeLabel
}

function formatEmailTitle(item: CustomerActivityItem, fallbackLabel: string): string {
  const subject = item.summary.subject
  if (typeof subject === 'string' && subject.length > 0) {
    return subject
  }
  const templateId = item.summary.template_id
  if (typeof templateId === 'string' && templateId.length > 0) {
    return translateEnumWithGenericFallback('emailTemplate', templateId)
  }
  return item.title.length > 0 ? item.title : fallbackLabel
}

function formatActivityTitle(item: CustomerActivityItem, emailFallback: string): string {
  if (item.type === 'consent') {
    return formatConsentTitle(item)
  }
  if (item.type === 'audit') {
    const action = typeof item.summary.action === 'string' ? item.summary.action : item.title
    return action.length > 0 ? formatStatusLabel(action) : item.title
  }
  if (item.type === 'email') {
    return formatEmailTitle(item, emailFallback)
  }
  return item.title
}

function ActivityTimelineRow({ item }: { item: CustomerActivityItem }) {
  const { t } = useInspectionTranslation('customers')
  useTranslation('enums')
  const Icon = TYPE_ICONS[item.type]
  const displayTitle = formatActivityTitle(item, t('activity.types.email'))

  return (
    <li
      className={cn(
        'relative flex flex-col gap-2 rounded-md border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between',
        item.ref_link && 'hover:bg-muted/50 focus-within:ring-2 focus-within:ring-ring',
      )}
    >
      <div className='flex min-w-0 items-start gap-3'>
        <div className='mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground'>
          <Icon className='h-4 w-4' aria-hidden='true' />
        </div>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-xs font-medium text-muted-foreground'>
              {t(ACTIVITY_TYPE_KEYS[item.type])}
            </span>
            <span className='text-xs text-muted-foreground'>·</span>
            <time dateTime={item.occurred_at} className='text-xs text-muted-foreground tabular-nums'>
              {formatDateTime(item.occurred_at)}
            </time>
            <ActivityStatusBadge type={item.type} status={item.summary.status} />
          </div>
          {item.ref_link ? (
            <Link
              to={item.ref_link}
              className='flex min-h-11 items-center text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[""] focus-visible:outline-none'
            >
              <span className='truncate'>{displayTitle}</span>
            </Link>
          ) : (
            <p className='truncate text-sm font-medium text-foreground'>{displayTitle}</p>
          )}
          <ActivitySummaryText item={item} />
        </div>
      </div>
    </li>
  )
}

function ActivityTimelineBody({
  items,
  isLoading,
  isError,
  hasActiveFilter,
  hasNextPage,
  isFetchingNextPage,
  onRetry,
  onResetFilters,
  onFetchNextPage,
  sentinelRef,
}: {
  items: CustomerActivityItem[]
  isLoading: boolean
  isError: boolean
  hasActiveFilter: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onRetry: () => void
  onResetFilters: () => void
  onFetchNextPage: () => void
  sentinelRef: React.RefObject<HTMLDivElement | null>
}) {
  const { t } = useInspectionTranslation('customers')

  if (isLoading) {
    return (
      <div role='status' className='space-y-3' aria-label={t('activity.loading')}>
        <Skeleton className='h-20 w-full' />
        <Skeleton className='h-20 w-full' />
        <Skeleton className='h-20 w-full' />
      </div>
    )
  }

  if (isError) {
    return (
      <Card>
        <CardContent className='flex flex-col items-center gap-3 py-8 text-center'>
          <p className='text-sm text-muted-foreground'>{t('activity.loadFailed')}</p>
          <button
            type='button'
            onClick={onRetry}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')}
          >
            {t('activity.retry')}
          </button>
        </CardContent>
      </Card>
    )
  }

  if (items.length === 0) {
    return (
      <Card>
        <CardContent className='flex flex-col items-center gap-3 py-8 text-center'>
          <p className='text-sm text-muted-foreground'>
            {hasActiveFilter ? t('activity.emptyFiltered') : t('activity.empty')}
          </p>
          {hasActiveFilter && (
            <button
              type='button'
              onClick={onResetFilters}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')}
            >
              {t('activity.resetFilters')}
            </button>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <div className='space-y-3'>
      <ul className='space-y-2'>
        {items.map((item) => (
          <ActivityTimelineRow key={`${item.type}-${item.id}`} item={item} />
        ))}
      </ul>
      <div ref={sentinelRef} className='h-1' aria-hidden='true' />
      {hasNextPage && (
        <div className='flex justify-center pt-2'>
          <button
            type='button'
            disabled={isFetchingNextPage}
            onClick={onFetchNextPage}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')}
          >
            {isFetchingNextPage ? t('activity.loadingMore') : t('activity.loadMore')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Below `lg` the contact card and notes follow this list (AUT-2837), so loading on scroll would keep pushing them away. */
const CONTENT_FOLLOWS_LIST_BELOW = 1024

/** Loads the next page when the end of the list scrolls into view; below `lg` only the "load more" button does. */
function useAutoLoadMore({
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: {
  hasNextPage: boolean | undefined
  isFetchingNextPage: boolean
  fetchNextPage: () => unknown
}) {
  const contentFollows = useIsBelowWidth(CONTENT_FOLLOWS_LIST_BELOW)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = sentinelRef.current
    if (contentFollows || !node || !hasNextPage || isFetchingNextPage || typeof IntersectionObserver === 'undefined') {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        void fetchNextPage()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [contentFollows, fetchNextPage, hasNextPage, isFetchingNextPage])
  return sentinelRef
}

export function CustomerActivityTimeline({ customerId }: { customerId: string }) {
  const { t } = useInspectionTranslation('customers')
  const access = useAccess()
  const showNotesChip = canReadCustomerNotes(access)
  const dunningEnabled = useAuthSession().data?.dunningEnabled === true
  const chipVisible = {
    notes: showNotesChip,
    dunning: dunningEnabled && can(access, 'finance.dunning.run'),
  }
  const visibleChips = ACTIVITY_FILTER_CHIPS.filter((chip) => chipVisible[chip.key as keyof typeof chipVisible] ?? true)
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedTypes = parseActivityTypesParam(searchParams.get('types'))
  const queryKey = customerKeys.activity(customerId, selectedTypes)
  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useCustomerActivity(customerId, selectedTypes)

  const sentinelRef = useAutoLoadMore({ hasNextPage, isFetchingNextPage, fetchNextPage })

  const updateTypes = (nextTypes: CustomerActivityType[]) => {
    const next = new URLSearchParams(searchParams)
    if (nextTypes.length > 0) {
      next.set('types', nextTypes.join(','))
    } else {
      next.delete('types')
    }
    setSearchParams(next, { replace: true })
  }

  const items = (data?.pages.flatMap((page) => (Array.isArray(page?.data) ? page.data : [])) ?? []).filter(hasVisibleChange)

  return (
    <div className='space-y-4'>
      <div
        role='group'
        aria-label={t('activity.filterLabel')}
        className='flex flex-wrap gap-2'
      >
        {visibleChips.map((chip) => {
          const active = isChipSelected(chip, selectedTypes)
          return (
            <button
              key={chip.key}
              type='button'
              aria-pressed={active}
              onClick={() => updateTypes(toggleActivityChip(chip, selectedTypes))}
              className={cn(
                buttonVariants({ variant: active ? 'default' : 'outline', size: 'sm' }),
                'min-h-11 px-3',
              )}
            >
              {t(ACTIVITY_FILTER_KEYS[chip.key])}
            </button>
          )
        })}
      </div>

      {items.length > 0 && <InfiniteListRefreshNotice queryKey={queryKey} />}

      <ActivityTimelineBody
        items={items}
        isLoading={isLoading}
        isError={isError}
        hasActiveFilter={selectedTypes.length > 0}
        hasNextPage={Boolean(hasNextPage)}
        isFetchingNextPage={isFetchingNextPage}
        onRetry={() => void refetch()}
        onResetFilters={() => updateTypes([])}
        onFetchNextPage={() => void fetchNextPage()}
        sentinelRef={sentinelRef}
      />
    </div>
  )
}
