import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import {
  BOOKING_REQUEST_REJECT_REASONS,
  useAcceptBookingRequest,
  useBookingRequests,
  getCustomerCandidates,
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
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { BookingRequestDoneTab, useHistoryView } from './BookingRequestHistory'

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
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{t('bookingRequests.holdUntil')}</dt>
            <dd>{formatDateTime(request.holdExpiresAt)}</dd>
          </div>
          {request.message ? <dd className="break-words">{request.message}</dd> : null}
        </dl>
        <div className="flex flex-wrap gap-2">
          <RegistryActionByIdButton
            {...shared}
            actionId={bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestAccept, request.id)}
            variant="default"
            className="max-md:min-h-11"
            label={t('bookingRequests.accept')}
          />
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

// A 409 with candidates keeps the dialog open so staff pick the customer; the next accept sends `customerId`.
async function runAccept(
  target: RequestItem | undefined,
  customerId: string | null,
  ctx: {
    mutate: (variables: { id: string; data?: { customerId: string } }) => Promise<unknown>
    ok: string
    failed: string
    close: () => void
    pickCustomer: (found: BookingCustomerCandidate[]) => void
  },
) {
  if (!target) return
  try {
    await ctx.mutate(customerId ? { id: target.id, data: { customerId } } : { id: target.id })
    toast.success(ctx.ok)
    ctx.close()
  } catch (error: unknown) {
    const found = getCustomerCandidates(error)
    if (found.length > 0) {
      ctx.pickCustomer(found)
      return
    }
    toast.error(getErrorMessage(error, ctx.failed))
    ctx.close()
  }
}

function RequestList({
  requests,
  items,
  buttonProps,
}: {
  requests: ReturnType<typeof useBookingRequests>
  items: RequestItem[]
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
        <EmptyDescription>{t('bookingRequests.empty')}</EmptyDescription>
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

function AcceptDialog({
  target,
  pending,
  candidates,
  selectedId,
  onSelect,
  onCancel,
  onConfirm,
}: {
  target: RequestItem | undefined
  pending: boolean
  candidates: BookingCustomerCandidate[]
  selectedId: string | null
  onSelect: (id: string) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('bookingRequests.acceptTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{target ? bookingRequestLabel(target) : ''}</DialogDescription>
          <p aria-hidden="true" className="text-sm font-medium">
            {target ? bookingRequestLabel(target) : ''}
          </p>
        </DialogHeader>
        {candidates.length > 0 ? (
          <CandidatePicker candidates={candidates} selectedId={selectedId} onSelect={onSelect} />
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
            {t('bookingRequests.cancel')}
          </Button>
          <Button
            className="max-md:min-h-11"
            disabled={pending || (candidates.length > 0 && selectedId === null)}
            onClick={onConfirm}
          >
            {candidates.length > 0 ? t('bookingRequests.candidateConfirm') : t('bookingRequests.acceptConfirm')}
          </Button>
        </DialogFooter>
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

/** Accept/reject dialog state of the open list; the registry actions (Cmd+K, buttons) open the dialogs through `page`. */
function useDecisionDialogs(items: RequestItem[], t: TFunction<'workshop'>) {
  const accept = useAcceptBookingRequest()
  const reject = useRejectBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<BookingCustomerCandidate[]>([])
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [reason, setReason] = useState<BookingRequestRejectReason>('NO_CAPACITY')

  const acceptTarget = items.find((item) => item.id === acceptId)
  const rejectTarget = items.find((item) => item.id === rejectId)
  const closeAccept = () => {
    setAcceptId(null)
    setCandidates([])
    setCustomerId(null)
  }
  const page: BookingRequestActionContext['page'] = {
    // Picker state belongs to one request: a new accept never inherits another request's candidates or choice.
    accept: (id) => {
      setCandidates([])
      setCustomerId(null)
      setAcceptId(id)
    },
    reject: (id) => {
      setReason('NO_CAPACITY')
      setRejectId(id)
    },
  }
  const confirmAccept = () =>
    runAccept(acceptTarget, customerId, {
      mutate: accept.mutateAsync,
      ok: t('bookingRequests.accepted'),
      failed: t('bookingRequests.acceptFailed'),
      close: closeAccept,
      pickCustomer: (found) => {
        setCandidates(found)
        setCustomerId(null)
      },
    })
  const confirmReject = () =>
    runDecision(rejectTarget, (id) => reject.mutateAsync({ id, reason }), {
      ok: t('bookingRequests.rejected'),
      failed: t('bookingRequests.rejectFailed'),
      done: () => setRejectId(null),
    })
  return {
    page,
    dialogs: (
      <>
        <AcceptDialog
          target={acceptTarget}
          pending={accept.isPending}
          candidates={candidates}
          selectedId={customerId}
          onSelect={setCustomerId}
          onCancel={closeAccept}
          onConfirm={() => void confirmAccept()}
        />
        <RejectDialog
          target={rejectTarget}
          pending={reject.isPending}
          reason={reason}
          onReason={setReason}
          onCancel={() => setRejectId(null)}
          onConfirm={() => void confirmReject()}
        />
      </>
    ),
  }
}

export default function BookingRequestsPage() {
  const { t } = useTranslation('workshop')
  const view = useHistoryView()
  const navigate = useNavigate()
  const access = useActionAccess()
  const requests = useBookingRequests()
  const items = useMemo(() => requests.data ?? [], [requests.data])
  const { page, dialogs } = useDecisionDialogs(items, t)
  const actions = useMemo(() => createBookingRequestActions(t), [t])
  const record: BookingRequestsActionRecord = {
    id: 'booking-requests',
    requests: items.map((item) => ({ id: item.id, label: bookingRequestLabel(item) })),
  }
  const runContext: BookingRequestActionContext = { navigate, page }
  // A Cmd+K link waits for the list, so the id finds its request.
  useRegistryActionParam(actions, requests.data ? record : null, runContext, access)
  const buttonProps: ButtonProps = { definitions: actions, record, runContext, access, showIcon: false as const }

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
        <TabsContent value="open" className="mt-4">
          <RequestList requests={requests} items={items} buttonProps={buttonProps} />
        </TabsContent>
        <TabsContent value="done" className="mt-4 space-y-4">
          <BookingRequestDoneTab q={view.q} draft={view.draft} onDraft={view.setDraft} />
        </TabsContent>
      </Tabs>

      {dialogs}
    </div>
  )
}
