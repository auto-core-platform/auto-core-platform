import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import {
  useBookingRequestHistory,
  type BookingRequestHistoryItem,
} from '@/api/online-booking'
import { useAuthSession } from '@/api/auth-session'
import { LoadMoreButton } from '@/components/list/LoadMoreButton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import type { ComponentProps } from 'react'
import {
  bookingRequestActionId,
  type BookingRequestActionContext,
  type BookingRequestHoldItem,
  type BookingRequestsActionRecord,
} from '@/features/actions/booking-request-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { formatDateTime } from '@/lib/format'

const SEARCH_DEBOUNCE_MS = 300

/** AUT-1891: tab (`tab=done`) and search (`q`) live in the URL, so a view can be bookmarked and survives reload. */
export function useHistoryView() {
  const [searchParams, setSearchParams] = useSearchParams()
  // Switched off, there are no open requests to decide: only the history is left.
  const bookingOff = useAuthSession().data?.onlineBookingEnabled === false
  const tab = bookingOff || searchParams.get('tab') === 'done' ? 'done' : 'open'
  const q = searchParams.get('q') ?? ''
  const [draft, setDraft] = useState(q)
  useEffect(() => {
    if (draft === q) return undefined
    const timer = window.setTimeout(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (draft.trim()) next.set('q', draft.trim())
          else next.delete('q')
          return next
        },
        { replace: true },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, q, setSearchParams])
  const setTab = (value: string) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value === 'done') next.set('tab', 'done')
        else next.delete('tab')
        return next
      },
      { replace: true },
    )
  return { tab, q, draft, setDraft, setTab, bookingOff }
}

/** AUT-3791: shown only when staff booked another start than the customer asked for. */
function RequestedSlotRow({ requestedStartAt }: { requestedStartAt: string | null }) {
  const { t } = useTranslation('workshop')
  if (!requestedStartAt) return null
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-muted-foreground">{t('bookingRequests.slotRequested')}</dt>
      <dd>{formatDateTime(requestedStartAt)}</dd>
    </div>
  )
}

type ButtonProps = Omit<ComponentProps<typeof RegistryActionByIdButton<BookingRequestsActionRecord, BookingRequestActionContext>>, 'actionId'>

/** The rows a Sperrvermerk can still protect, named as Cmd+K lists them. */
export function decidedHoldItems(items: BookingRequestHistoryItem[]): BookingRequestHoldItem[] {
  return items
    .filter((item) => !item.anonymized)
    .map((item) => ({ id: item.id, label: `${item.customerName} · ${item.plate}`, hold: item.retentionHold }))
}

function HistoryBadges({ item }: { item: BookingRequestHistoryItem }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap gap-1">
      {item.retentionHold ? <Badge variant="outline">{t('bookingRequests.holdBadge')}</Badge> : null}
      <Badge variant={item.status === 'ACCEPTED' ? 'default' : 'secondary'}>
        {t(`bookingRequests.status.${item.status}`)}
      </Badge>
    </div>
  )
}

/** Sets or lifts the Sperrvermerk; an anonymised row has nothing left to keep. */
function HoldButton({ item, buttonProps }: { item: BookingRequestHistoryItem; buttonProps: ButtonProps }) {
  const { t } = useTranslation('workshop')
  if (item.anonymized) return null
  return (
    <RegistryActionByIdButton
      {...buttonProps}
      actionId={bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestRetentionHold, item.id)}
      variant="ghost"
      className="max-md:min-h-11"
      label={t(item.retentionHold ? 'bookingRequests.holdLift' : 'bookingRequests.holdAdd')}
    />
  )
}

function HistoryCard({ item, buttonProps }: { item: BookingRequestHistoryItem; buttonProps: ButtonProps }) {
  const { t } = useTranslation('workshop')
  return (
    <Card data-testid="booking-request-history-card">
      <CardContent className="space-y-2 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words font-medium">
              {item.anonymized ? t('bookingRequests.anonymized') : item.customerName}
            </p>
            <p className="break-words text-sm text-muted-foreground">
              {[item.plate, item.vehicleLabel].filter(Boolean).join(' · ')}
            </p>
          </div>
          <HistoryBadges item={item} />
        </div>
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.type')}</dt>
            <dd>{item.appointmentTypeName}</dd>
          </div>
          <RequestedSlotRow requestedStartAt={item.requestedStartAt} />
          {item.slotStartAt ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">
                {t(item.attached ? 'bookingRequests.slotReleased' : 'bookingRequests.slot')}
              </dt>
              <dd>{formatDateTime(item.slotStartAt)}</dd>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.decidedAt')}</dt>
            <dd data-testid="booking-request-decided">
              {item.decidedByName ? `${t('bookingRequests.decidedBy', { name: item.decidedByName })}, ` : ''}
              {formatDateTime(item.decidedAt)}
            </dd>
          </div>
          {item.reason ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t('bookingRequests.reason')}</dt>
              <dd>{t(`bookingRequests.reasons.${item.reason}`)}</dd>
            </div>
          ) : null}
        </dl>
        {item.orderId ? (
          <Button asChild variant="outline" className="max-md:min-h-11">
            <Link to={`/workshop/orders/${item.orderId}`}>
              {t('bookingRequests.openOrder', { number: item.orderNumber ?? '' })}
            </Link>
          </Button>
        ) : null}
        <HoldButton item={item} buttonProps={buttonProps} />
      </CardContent>
    </Card>
  )
}

function BookingRequestHistory({ q, buttonProps }: { q: string; buttonProps: ButtonProps }) {
  const { t } = useTranslation('workshop')
  const history = useBookingRequestHistory(q)
  if (history.isError && !history.data) {
    return (
      <div role="alert" className="rounded-xl border p-6 text-sm text-destructive">
        <p>{t('bookingRequests.loadFailed')}</p>
      </div>
    )
  }
  if (!history.data) return <Skeleton className="h-40 w-full rounded-xl" />
  const pages = history.data.pages
  const items = pages.flatMap((page) => page.items)
  const expiredThisWeek = pages[0]?.expiredThisWeek ?? 0
  return (
    <div className="space-y-4">
      {expiredThisWeek > 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="booking-requests-expired-week">
          {t('bookingRequests.expiredThisWeek', { count: expiredThisWeek })}
        </p>
      ) : null}
      {items.length === 0 ? (
        <Empty className="rounded-xl border">
          <EmptyDescription>{t(q ? 'bookingRequests.historyNoMatch' : 'bookingRequests.historyEmpty')}</EmptyDescription>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <HistoryCard key={item.id} item={item} buttonProps={buttonProps} />
          ))}
        </div>
      )}
      {history.hasNextPage ? (
        <LoadMoreButton isLoading={history.isFetchingNextPage} onLoadMore={() => void history.fetchNextPage()} />
      ) : null}
    </div>
  )
}

export function BookingRequestDoneTab({
  q,
  draft,
  onDraft,
  buttonProps,
}: {
  buttonProps: ButtonProps
  q: string
  draft: string
  onDraft: (value: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <Input
        type="search"
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        placeholder={t('bookingRequests.searchPlaceholder')}
        aria-label={t('bookingRequests.searchLabel')}
        maxLength={120}
        data-testid="booking-requests-search"
      />
      <BookingRequestHistory q={q} buttonProps={buttonProps} />
    </>
  )
}
