import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import {
  BOOKING_REQUEST_REJECT_REASONS,
  useAcceptBookingRequest,
  useBookingRequests,
  useRejectBookingRequest,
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

export default function BookingRequestsPage() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useActionAccess()
  const requests = useBookingRequests()
  const accept = useAcceptBookingRequest()
  const reject = useRejectBookingRequest()
  const [acceptId, setAcceptId] = useState<string | null>(null)
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [reason, setReason] = useState<BookingRequestRejectReason>('NO_CAPACITY')

  const items = useMemo(() => requests.data ?? [], [requests.data])
  const actions = useMemo(() => createBookingRequestActions(t), [t])
  const record: BookingRequestsActionRecord = {
    id: 'booking-requests',
    requests: items.map((item) => ({ id: item.id, label: bookingRequestLabel(item) })),
  }
  const runContext: BookingRequestActionContext = {
    navigate,
    page: {
      accept: (id) => setAcceptId(id),
      reject: (id) => {
        setReason('NO_CAPACITY')
        setRejectId(id)
      },
    },
  }
  // A Cmd+K link waits for the list, so the id finds its request.
  useRegistryActionParam(actions, requests.data ? record : null, runContext, access)

  const acceptTarget = items.find((item) => item.id === acceptId)
  const rejectTarget = items.find((item) => item.id === rejectId)

  const confirmAccept = async () => {
    if (!acceptTarget) return
    try {
      await accept.mutateAsync({ id: acceptTarget.id })
      toast.success(t('bookingRequests.accepted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bookingRequests.acceptFailed')))
    } finally {
      setAcceptId(null)
    }
  }
  const confirmReject = async () => {
    if (!rejectTarget) return
    try {
      await reject.mutateAsync({ id: rejectTarget.id, reason })
      toast.success(t('bookingRequests.rejected'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bookingRequests.rejectFailed')))
    } finally {
      setRejectId(null)
    }
  }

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
            {t('bookingRequests.hint')}
          </InfoHint>
        }
      />

      {requests.isError && !requests.data ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-sm text-destructive">
          <p>{t('bookingRequests.loadFailed')}</p>
        </div>
      ) : !requests.data ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : items.length === 0 ? (
        <Empty className="rounded-xl border">
          <EmptyDescription>{t('bookingRequests.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((request) => (
            <RequestCard key={request.id} request={request} buttonProps={buttonProps} />
          ))}
        </div>
      )}

      <Dialog open={acceptTarget !== undefined} onOpenChange={(open) => (open ? undefined : setAcceptId(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bookingRequests.acceptTitle')}</DialogTitle>
            <DialogDescription>{acceptTarget ? bookingRequestLabel(acceptTarget) : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="max-md:min-h-11" onClick={() => setAcceptId(null)}>
              {t('bookingRequests.cancel')}
            </Button>
            <Button className="max-md:min-h-11" disabled={accept.isPending} onClick={() => void confirmAccept()}>
              {t('bookingRequests.acceptConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectTarget !== undefined} onOpenChange={(open) => (open ? undefined : setRejectId(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bookingRequests.rejectTitle')}</DialogTitle>
            <DialogDescription>{rejectTarget ? bookingRequestLabel(rejectTarget) : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="booking-request-reason">{t('bookingRequests.reason')}</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as BookingRequestRejectReason)}>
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
            <Button variant="outline" className="max-md:min-h-11" onClick={() => setRejectId(null)}>
              {t('bookingRequests.cancel')}
            </Button>
            <Button
              variant="destructive"
              className="max-md:min-h-11"
              disabled={reject.isPending}
              onClick={() => void confirmReject()}
            >
              {t('bookingRequests.rejectConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
