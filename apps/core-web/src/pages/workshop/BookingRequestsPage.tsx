import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import {
  BOOKING_REQUEST_REJECT_REASONS,
  useBookingRequests,
  useRejectBookingRequest,
  type BookingCustomerCandidate,
  type BookingRequestItem,
  type BookingRequestRejectReason,
} from '@/api/online-booking'
import type { Access } from '@/access/access'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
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
import { useAcceptFlow } from '@/features/workshop/booking-requests/use-accept-flow'
import { RescheduleSlotPicker } from '@/features/workshop/booking-requests/RescheduleSlotPicker'
import { type RescheduleSlot } from '@/features/workshop/booking-requests/reschedule-slot'
import { filterBookingRequests } from '@/lib/booking-request-match'
import { BookingRequestSearchField } from './booking-request-search'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { OpenOrderNotice } from '@/components/workshop/BookingRequestOpenOrder'
import { BookingRequestDoneTab, useHistoryView } from './BookingRequestHistory'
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

function RequestCard({
  request,
  buttonProps,
}: {
  request: BookingRequestItem
  buttonProps: ButtonProps
}) {
  const { t } = useTranslation('workshop')
  const shared = buttonProps
  return (
    <Card data-testid="booking-request-card">
      <CardContent className="space-y-3 pt-6">
        <div className="min-w-0">
          <p className="break-words font-medium">{request.customerName}</p>
          <p className="break-words text-sm text-muted-foreground">
            {[request.plate, request.vehicleLabel].filter(Boolean).join(' · ')}
          </p>
        </div>
        <RequestContact request={request} />
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.type')}</dt>
            <dd>{request.appointmentTypeName}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.slot')}</dt>
            <dd>
              {formatDateTime(request.slotStartAt)} – {formatDateTime(request.slotEndAt)}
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
            <dd>{formatDateTime(request.holdExpiresAt)}</dd>
          </div>
          {request.message ? <dd className="break-words">{request.message}</dd> : null}
        </dl>
        <OpenOrderNotice order={request.openOrder} />
        <div className="flex flex-wrap gap-2">
          <RegistryActionByIdButton
            {...shared}
            actionId={bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestAccept, request.id)}
            variant="default"
            className="max-md:min-h-11"
            label={request.openOrder ? t('bookingRequests.attach') : t('bookingRequests.accept')}
          />
          {request.openOrder ? null : (
            <RegistryActionByIdButton
              {...shared}
              actionId={bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestReschedule, request.id)}
              variant="outline"
              className="max-md:min-h-11"
              label={t('bookingRequests.reschedule')}
            />
          )}
          <RegistryActionByIdButton
            {...shared}
            actionId={bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestReject, request.id)}
            variant="outline"
            className="max-md:min-h-11"
            label={t('bookingRequests.reject')}
          />
        </div>
      </CardContent>
    </Card>
  )
}

type RequestItem = NonNullable<ReturnType<typeof useBookingRequests>['data']>[number]

async function runDecision(
  target: RequestItem | undefined,
  mutate: (id: string) => Promise<unknown>,
  messages: { ok: string; failed: string; done: () => void },
) {
  if (!target) return
  try {
    await mutate(target.id)
    toast.success(messages.ok)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, messages.failed))
  } finally {
    messages.done()
  }
}

function RequestList({
  requests,
  items,
  searching,
  buttonProps,
}: {
  requests: ReturnType<typeof useBookingRequests>
  items: RequestItem[]
  searching: boolean
  buttonProps: ButtonProps
}) {
  const { t } = useTranslation('workshop')
  if (requests.isError && !requests.data) {
    return (
      <div role="alert" className="rounded-xl border p-6 text-sm text-destructive">
        <p>{t('bookingRequests.loadFailed')}</p>
      </div>
    )
  }
  if (!requests.data) return <Skeleton className="h-40 w-full rounded-xl" />
  if (items.length === 0) {
    return (
      <Empty className="rounded-xl border">
        <EmptyDescription>{t(searching ? 'bookingRequests.noMatch' : 'bookingRequests.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {items.map((request) => (
        <RequestCard key={request.id} request={request} buttonProps={buttonProps} />
      ))}
    </div>
  )
}

function CandidatePicker({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: BookingCustomerCandidate[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <fieldset className="space-y-2" data-testid="booking-request-candidates">
      <legend className="text-sm font-medium">{t('bookingRequests.candidatesTitle')}</legend>
      <p className="text-sm text-muted-foreground">{t('bookingRequests.candidatesHint')}</p>
      {candidates.map((candidate) => (
        <label
          key={candidate.id}
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-2 text-sm has-[:checked]:border-primary"
        >
          <input
            type="radio"
            name="booking-request-customer"
            className="mt-1"
            checked={selectedId === candidate.id}
            onChange={() => onSelect(candidate.id)}
          />
          <span className="min-w-0 break-words">
            {candidate.firstName} {candidate.lastName}
            {candidate.blockLevel !== 'NONE' ? ` · ${t('bookingRequests.candidateBlocked')}` : ''}
            <span className="block text-muted-foreground">
              {[candidate.email, candidate.phone].filter(Boolean).join(' · ')}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function confirmKey(
  hasCandidates: boolean,
  reschedule: boolean,
  attach: boolean,
):
  | 'bookingRequests.candidateConfirm'
  | 'bookingRequests.rescheduleConfirm'
  | 'bookingRequests.attachConfirm'
  | 'bookingRequests.acceptConfirm' {
  if (hasCandidates) return 'bookingRequests.candidateConfirm'
  if (attach) return 'bookingRequests.attachConfirm'
  return reschedule ? 'bookingRequests.rescheduleConfirm' : 'bookingRequests.acceptConfirm'
}

function AcceptFooter({
  pending,
  hasCandidates,
  selectedId,
  reschedule,
  attach,
  slot,
  onCancel,
  onConfirm,
}: {
  pending: boolean
  hasCandidates: boolean
  selectedId: string | null
  reschedule: boolean
  attach: boolean
  slot: RescheduleSlot | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  const missingChoice = hasCandidates ? selectedId === null : reschedule && slot === null
  return (
    <DialogFooter className="gap-2">
      <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
        {t('bookingRequests.cancel')}
      </Button>
      <Button className="max-md:min-h-11" disabled={pending || missingChoice} onClick={onConfirm}>
        {t(confirmKey(hasCandidates, reschedule, attach))}
      </Button>
    </DialogFooter>
  )
}

function SlotSection({
  target,
  slot,
  onSlot,
}: {
  target: RequestItem | undefined
  slot: RescheduleSlot | null
  onSlot: (slot: RescheduleSlot | null) => void
}) {
  if (!target) return null
  return <RescheduleSlotPicker key={target.id} request={target} selected={slot} onSelect={onSlot} />
}

function acceptDialogMode(reschedule: boolean, openOrder: RequestItem['openOrder'] | undefined) {
  if (reschedule) return { titleKey: 'bookingRequests.rescheduleTitle', attach: false } as const
  return openOrder
    ? ({ titleKey: 'bookingRequests.attachTitle', attach: true } as const)
    : ({ titleKey: 'bookingRequests.acceptTitle', attach: false } as const)
}

function AcceptDialog({
  target,
  reschedule,
  slot,
  onSlot,
  pending,
  candidates,
  selectedId,
  onSelect,
  onCancel,
  onConfirm,
}: {
  target: RequestItem | undefined
  reschedule: boolean
  slot: RescheduleSlot | null
  onSlot: (slot: RescheduleSlot | null) => void
  pending: boolean
  candidates: BookingCustomerCandidate[]
  selectedId: string | null
  onSelect: (id: string) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  const { titleKey, attach } = acceptDialogMode(reschedule, target?.openOrder)
  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(titleKey)}</DialogTitle>
          <DialogDescription className="sr-only">{target ? bookingRequestLabel(target) : ''}</DialogDescription>
          <p aria-hidden="true" className="text-sm font-medium">
            {target ? bookingRequestLabel(target) : ''}
          </p>
        </DialogHeader>
        <OpenOrderNotice order={target?.openOrder} />
        {candidates.length > 0 ? (
          <CandidatePicker candidates={candidates} selectedId={selectedId} onSelect={onSelect} />
        ) : (
          <SlotSection target={reschedule ? target : undefined} slot={slot} onSlot={onSlot} />
        )}
        <AcceptFooter
          pending={pending}
          hasCandidates={candidates.length > 0}
          selectedId={selectedId}
          reschedule={reschedule}
          attach={attach}
          slot={slot}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  )
}

function RejectDialog({
  target,
  pending,
  reason,
  onReason,
  onCancel,
  onConfirm,
}: {
  target: RequestItem | undefined
  pending: boolean
  reason: BookingRequestRejectReason
  onReason: (reason: BookingRequestRejectReason) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('bookingRequests.rejectTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{target ? bookingRequestLabel(target) : ''}</DialogDescription>
          <p aria-hidden="true" className="text-sm font-medium">
            {target ? bookingRequestLabel(target) : ''}
          </p>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="booking-request-reason">{t('bookingRequests.reason')}</Label>
          <Select value={reason} onValueChange={(value) => onReason(value as BookingRequestRejectReason)}>
            <SelectTrigger id="booking-request-reason" className="max-md:min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BOOKING_REQUEST_REJECT_REASONS.map((value) => (
                <SelectItem key={value} value={value} className="max-md:min-h-11">
                  {t(`bookingRequests.reasons.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
            {t('bookingRequests.cancel')}
          </Button>
          <Button variant="destructive" className="max-md:min-h-11" disabled={pending} onClick={onConfirm}>
            {t('bookingRequests.rejectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function BookingRequestsPage() {
  const { t } = useTranslation('workshop')
  const view = useHistoryView()
  const navigate = useNavigate()
  const access = useActionAccess()
  const requests = useBookingRequests()
  const flow = useAcceptFlow()
  const reject = useRejectBookingRequest()
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [reason, setReason] = useState<BookingRequestRejectReason>('NO_CAPACITY')

  const items = useMemo(() => requests.data ?? [], [requests.data])
  const visibleItems = useMemo(() => filterBookingRequests(items, view.q), [items, view.q])
  const actions = useMemo(() => createBookingRequestActions(t), [t])
  const record: BookingRequestsActionRecord = {
    id: 'booking-requests',
    requests: items.map((item) => ({ id: item.id, label: bookingRequestLabel(item) })),
  }
  const runContext: BookingRequestActionContext = {
    navigate,
    page: {
      accept: flow.openAccept,
      reschedule: flow.openReschedule,
      reject: (id) => {
        setReason('NO_CAPACITY')
        setRejectId(id)
      },
    },
  }
  // A Cmd+K link waits for the list, so the id finds its request.
  useRegistryActionParam(actions, requests.data ? record : null, runContext, access)

  const acceptTarget = items.find((item) => item.id === flow.acceptId)
  const rejectTarget = items.find((item) => item.id === rejectId)

  const confirmReject = () =>
    runDecision(rejectTarget, (id) => reject.mutateAsync({ id, reason }), {
      ok: t('bookingRequests.rejected'),
      failed: t('bookingRequests.rejectFailed'),
      done: () => setRejectId(null),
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
        <TabsList>
          <TabsTrigger value="open" className="max-md:min-h-11">
            {t('bookingRequests.tabOpen')}
          </TabsTrigger>
          <TabsTrigger value="done" className="max-md:min-h-11">
            {t('bookingRequests.tabDone')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="open" className="mt-4 space-y-4">
          <BookingRequestSearchField value={view.draft} onChange={view.setDraft} />
          <RequestList requests={requests} items={visibleItems} searching={view.q.trim() !== ''} buttonProps={buttonProps} />
        </TabsContent>
        <TabsContent value="done" className="mt-4 space-y-4">
          <BookingRequestDoneTab q={view.q} draft={view.draft} onDraft={view.setDraft} />
        </TabsContent>
      </Tabs>

      <AcceptDialog
        target={acceptTarget}
        reschedule={flow.reschedule}
        slot={flow.slot}
        onSlot={flow.setSlot}
        pending={flow.pending}
        candidates={flow.candidates}
        selectedId={flow.customerId}
        onSelect={flow.setCustomerId}
        onCancel={flow.close}
        onConfirm={() => acceptTarget && void flow.confirm(acceptTarget.slotStartAt, flow.reschedule ? null : acceptTarget.openOrder)}
      />
      <RejectDialog
        target={rejectTarget}
        pending={reject.isPending}
        reason={reason}
        onReason={setReason}
        onCancel={() => setRejectId(null)}
        onConfirm={() => void confirmReject()}
      />
    </div>
  )
}
