import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import {
  useBookingRequestHistory,
  useBookingRequests,
  useRejectBookingRequest,
  useSetBookingRetentionHold,
  type BookingRequestItem,
} from '@/api/online-booking'
import type { Access } from '@/access/access'
import { BookingAcceptDialog } from '@/components/workshop/BookingAcceptDialog'
import { OpenOrderNotice } from '@/components/workshop/BookingRequestOpenOrder'
import { BookingRejectDialog, rejectPayload, useRejectDraft } from '@/components/workshop/BookingRejectDialog'
import { BookingMatchBadges } from '@/components/workshop/BookingMatchBadges'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  bookingRequestActionId,
  createBookingRequestActions,
  type BookingRequestActionContext,
  type BookingRequestActionDefinition,
  type BookingRequestsActionRecord,
} from '@/features/actions/booking-request-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { activeOrderToastOptions, useAcceptFlow } from '@/features/workshop/booking-requests/use-accept-flow'
import { filterBookingRequests } from '@/lib/booking-request-match'
import { BookingRequestSearchField } from './booking-request-search'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime, formatSlotRange } from '@/lib/format'
import {
  bookingRequestHoldRemainingMs,
  formatHoldRemaining,
  isBookingRequestHoldExpired,
  isBookingRequestHoldUrgent,
  sortByHoldExpiry,
  useNowTick,
} from '@/features/booking-requests/booking-request-time'
import { BookingRequestsEmpty, BookingRequestsLoadError } from '@/components/workshop/BookingRequestsStates'
import { BookingRequestDoneTab, decidedHoldItems, useHistoryView } from './BookingRequestHistory'
import { contactHref } from '@/components/contact/contact-href'

export function bookingRequestLabel(request: Pick<BookingRequestItem, 'customerName' | 'plate' | 'slotStartAt'>): string {
  return `${request.customerName} · ${request.plate} · ${formatDateTime(request.slotStartAt)}`
}

type ButtonProps = {
  definitions: BookingRequestActionDefinition[]
  record: BookingRequestsActionRecord
  runContext: BookingRequestActionContext
  access: Access
  showIcon: false
}

const CONTACT_LINK_CLASS =
  'inline-flex min-h-11 min-w-0 items-center break-all text-primary hover:underline pointer-coarse:min-h-11 md:min-h-6'

function RequestContact({ request }: { request: Pick<BookingRequestItem, 'phone' | 'email'> }) {
  const phone = request.phone?.trim()
  const email = request.email?.trim()
  if (!phone && !email) return null
  return (
    <div className="flex flex-wrap gap-x-4 text-sm" data-testid="booking-request-contact">
      {phone ? (
        <a href={contactHref('phone', phone)} className={CONTACT_LINK_CLASS}>
          {phone}
        </a>
      ) : null}
      {email ? (
        <a href={contactHref('email', email)} className={CONTACT_LINK_CLASS}>
          {email}
        </a>
      ) : null}
    </div>
  )
}

function HoldRemaining({ request, now }: { request: BookingRequestItem; now: number }) {
  const { t } = useTranslation('workshop')
  if (isBookingRequestHoldExpired(request, now)) {
    return <span className="font-medium">{t('bookingRequests.expired')}</span>
  }
  return (
    <span className='font-medium text-destructive' data-urgent='true'>
      {t('bookingRequests.expiresIn', { duration: formatHoldRemaining(bookingRequestHoldRemainingMs(request, now)) })}
    </span>
  )
}

function HoldDeadline({ request, now }: { request: BookingRequestItem; now: number }) {
  // The remaining time only matters when the deadline is close or passed; the date already states it otherwise.
  const showRemaining = isBookingRequestHoldExpired(request, now) || isBookingRequestHoldUrgent(request, now)
  return (
    <>
      {formatDateTime(request.holdExpiresAt)}
      {showRemaining ? (
        <>
          {' · '}
          <HoldRemaining request={request} now={now} />
        </>
      ) : null}
    </>
  )
}

/**
 * A live order on the requested day is joined; on other days a second appointment is offered as well (AUT-3776).
 */
function RequestDecisions({ request, buttonProps }: { request: BookingRequestItem; buttonProps: ButtonProps }) {
  const { t } = useTranslation('workshop')
  const separate = request.openOrder?.separateAllowed === true
  const button = (parentId: string, label: string, primary = false) => (
    <RegistryActionByIdButton
      {...buttonProps}
      actionId={bookingRequestActionId(parentId, request.id)}
      variant={primary ? 'default' : 'outline'}
      className="max-md:min-h-11"
      label={label}
    />
  )
  return (
    <div className="flex flex-wrap gap-2">
      {separate ? button(ENTITY_ACTION_IDS.bookingRequestAcceptSeparate, t('bookingRequests.acceptSeparate'), true) : null}
      {button(
        ENTITY_ACTION_IDS.bookingRequestAccept,
        request.openOrder ? t('bookingRequests.attach') : t('bookingRequests.accept'),
        // AUT-3816: a stranger's request is never the obvious thing to add.
        !separate && request.openOrder?.requesterMatches !== false,
      )}
      {!request.openOrder || separate
        ? button(ENTITY_ACTION_IDS.bookingRequestReschedule, t('bookingRequests.reschedule'))
        : null}
      {button(ENTITY_ACTION_IDS.bookingRequestReject, t('bookingRequests.reject'))}
    </div>
  )
}

function RequestCard({
  request,
  buttonProps,
  now,
}: {
  request: BookingRequestItem
  buttonProps: ButtonProps
  now: number
}) {
  const { t } = useTranslation('workshop')
  const expired = isBookingRequestHoldExpired(request, now)
  return (
    <Card data-testid="booking-request-card" data-expired={expired} className={expired ? 'border-dashed bg-muted' : undefined}>
      <CardContent className="space-y-3 pt-6">
        <div className="min-w-0">
          <p className="break-words font-medium">{request.customerName}</p>
          <p className="break-words text-sm text-muted-foreground">
            {[request.plate, request.vehicleLabel].filter(Boolean).join(' · ')}
          </p>
        </div>
        <BookingMatchBadges customerStatus={request.customerStatus} vehicleStatus={request.vehicleStatus} />
        <RequestContact request={request} />
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.type')}</dt>
            <dd>{request.appointmentTypeName}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.slot')}</dt>
            <dd>
              {formatSlotRange(request.slotStartAt, request.slotEndAt)}
            </dd>
          </div>
          {request.bayName ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t('bookingRequests.bay')}</dt>
              <dd>{request.bayName}</dd>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.holdUntil')}</dt>
            <dd>
              <HoldDeadline request={request} now={now} />
            </dd>
          </div>
          {request.message ? <dd className="break-words">{request.message}</dd> : null}
        </dl>
        <OpenOrderNotice order={request.openOrder} />
        {expired ? null : <RequestDecisions request={request} buttonProps={buttonProps} />}
      </CardContent>
    </Card>
  )
}

type RequestItem = NonNullable<ReturnType<typeof useBookingRequests>['data']>[number]

async function runDecision(
  target: RequestItem | undefined,
  mutate: (id: string) => Promise<unknown>,
  messages: { ok: string; failed: string; done: () => void; orderLabel: string; navigate: (to: string) => void },
) {
  if (!target) return
  try {
    await mutate(target.id)
    toast.success(messages.ok)
  } catch (error: unknown) {
    toast.error(
      getErrorMessage(error, messages.failed),
      activeOrderToastOptions(error, messages.orderLabel, messages.navigate),
    )
  } finally {
    messages.done()
  }
}

function RequestList({
  requests,
  items,
  searching,
  buttonProps,
  now,
  onShowHistory,
}: {
  requests: ReturnType<typeof useBookingRequests>
  items: RequestItem[]
  searching: boolean
  buttonProps: ButtonProps
  now: number
  onShowHistory: () => void
}) {
  const { t } = useTranslation('workshop')
  if (requests.isError && !requests.data) {
    return <BookingRequestsLoadError onRetry={() => void requests.refetch()} />
  }
  if (!requests.data) return <Skeleton className="h-40 w-full rounded-xl" />
  if (items.length === 0 && !searching) {
    return <BookingRequestsEmpty access={buttonProps.access} onShowHistory={onShowHistory} />
  }
  if (items.length === 0) {
    return (
      <Empty className="rounded-xl border">
        <EmptyDescription>{t('bookingRequests.noMatch')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {items.map((request) => (
        <RequestCard key={request.id} request={request} buttonProps={buttonProps} now={now} />
      ))}
    </div>
  )
}

/** All open requests, the search hits soonest hold first, and the clock that keeps their remaining time true. */
function useVisibleRequests(data: RequestItem[] | undefined, q: string, bookingOff: boolean) {
  const items = useMemo(() => data ?? [], [data])
  const now = useNowTick()
  const visibleItems = useMemo(() => sortByHoldExpiry(filterBookingRequests(items, q), now), [items, q, now])
  // Switched off, no open list is coming, so nothing has to wait for it.
  return { items, now, visibleItems, listSettled: bookingOff || data !== undefined }
}

/** The Sperrvermerk on decided requests: who can carry one (Cmd+K) and how it is set or lifted. */
function useRetentionHoldActions(q: string, enabled: boolean) {
  const { t } = useTranslation('workshop')
  const history = useBookingRequestHistory(q, { enabled })
  const hold = useSetBookingRetentionHold()
  const setRetentionHold = (id: string, value: boolean) =>
    hold.mutate(
      { id, hold: value },
      {
        onSuccess: () => toast.success(t(value ? 'bookingRequests.holdSet' : 'bookingRequests.holdLifted')),
        onError: (error) => toast.error(getErrorMessage(error, t('bookingRequests.holdFailed'))),
      },
    )
  return { decided: decidedHoldItems(history.data?.pages.flatMap((page) => page.items) ?? []), setRetentionHold }
}

function RequestTabList({ bookingOff }: { bookingOff: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <TabsList>
      {bookingOff ? null : (
        <TabsTrigger value="open" className="max-md:min-h-11">
          {t('bookingRequests.tabOpen')}
        </TabsTrigger>
      )}
      <TabsTrigger value="done" className="max-md:min-h-11">
        {t('bookingRequests.tabDone')}
      </TabsTrigger>
    </TabsList>
  )
}

export default function BookingRequestsPage() {
  const { t } = useTranslation('workshop')
  const view = useHistoryView()
  const navigate = useNavigate()
  const access = useActionAccess()
  const requests = useBookingRequests({ enabled: !view.bookingOff })
  const flow = useAcceptFlow()
  const reject = useRejectBookingRequest()
  const retention = useRetentionHoldActions(view.q, view.tab === 'done')
  const { rejectId, draft, setDraft, open: openReject, close: closeReject } = useRejectDraft()

  const { items, now, visibleItems, listSettled } = useVisibleRequests(requests.data, view.q, view.bookingOff)
  const actions = useMemo(() => createBookingRequestActions(t), [t])
  const record: BookingRequestsActionRecord = {
    id: 'booking-requests',
    requests: items.map((item) => ({
      id: item.id,
      label: bookingRequestLabel(item),
      separateAllowed: item.openOrder?.separateAllowed,
    })),
    decided: retention.decided,
  }
  const runContext: BookingRequestActionContext = {
    navigate,
    page: {
      accept: flow.openAccept,
      acceptSeparate: flow.openSeparate,
      reschedule: flow.openReschedule,
      reject: openReject,
      setRetentionHold: retention.setRetentionHold,
    },
  }
  // A Cmd+K link waits for the list, so the id finds its request.
  useRegistryActionParam(actions, listSettled ? record : null, runContext, access)

  const acceptTarget = items.find((item) => item.id === flow.acceptId)
  const rejectTarget = items.find((item) => item.id === rejectId)

  const confirmReject = () =>
    runDecision(rejectTarget, (id) => reject.mutateAsync({ id, ...rejectPayload(draft)! }), {
      ok: t('bookingRequests.rejected'),
      failed: t('bookingRequests.rejectFailed'),
      done: closeReject,
      orderLabel: t('bookingRequests.openOrderAction'),
      navigate,
    })

  const buttonProps: ButtonProps = {
    definitions: actions,
    record,
    runContext,
    access,
    showIcon: false as const,
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('bookingRequests.title')}
        actions={
          <InfoHint label={t('bookingRequests.hintLabel')} data-testid="booking-requests-info" align="end">
            {t('bookingRequests.infoText')}
          </InfoHint>
        }
      />

      <Tabs value={view.tab} onValueChange={view.setTab}>
        <RequestTabList bookingOff={view.bookingOff} />
        <TabsContent value="open" className="mt-4 space-y-4">
          <BookingRequestSearchField value={view.draft} onChange={view.setDraft} />
          <RequestList
            requests={requests}
            items={visibleItems}
            searching={view.q.trim() !== ''}
            buttonProps={buttonProps}
            now={now}
            onShowHistory={() => view.setTab('done')}
          />
        </TabsContent>
        <TabsContent value="done" className="mt-4 space-y-4">
          <BookingRequestDoneTab q={view.q} draft={view.draft} onDraft={view.setDraft} buttonProps={buttonProps} />
        </TabsContent>
      </Tabs>

      <BookingAcceptDialog
        target={acceptTarget}
        label={acceptTarget ? bookingRequestLabel(acceptTarget) : ''}
        reschedule={flow.reschedule}
        separate={flow.separate}
        slot={flow.slot}
        onSlot={flow.setSlot}
        pending={flow.pending}
        ownerConflict={flow.ownerConflict}
        onUseVehicle={() => acceptTarget && void flow.useConflictVehicle(acceptTarget.slotStartAt)}
        onCancel={flow.close}
        onConfirm={(data) =>
          acceptTarget &&
          void flow.confirm(data, acceptTarget.slotStartAt, data.attachToOrderId ? acceptTarget.openOrder : null)
        }
      />
      <BookingRejectDialog
        open={rejectTarget !== undefined}
        label={rejectTarget ? bookingRequestLabel(rejectTarget) : ''}
        pending={reject.isPending}
        draft={draft}
        onDraft={setDraft}
        onCancel={closeReject}
        onConfirm={() => void confirmReject()}
      />
    </div>
  )
}
