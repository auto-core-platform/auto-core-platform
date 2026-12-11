import type { TFunction } from 'i18next'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import {
  recordWorkshopReadyPhoneInformed,
  resendWorkshopReadyEmail,
  type WorkshopReadyEmailNotice,
} from '@/api/workshop-ready-email'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useAccess } from '@/access/use-access'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderReadyEmailActions,
  type WorkOrderReadyEmailActionContext,
  type WorkOrderReadyEmailActionRecord,
} from '@/features/actions/work-order-ready-email-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { ReadyEmailConfirmDialog } from './ReadyEmailConfirmDialog'
import { canRecordPhoneInformed, isReadyEmailProblem, readyEmailFix } from './ready-email-actions'

function noticeText(t: TFunction<'workshop'>, code: WorkshopReadyEmailNotice['code']): string {
  switch (code) {
    case 'BLOCKED_NO_CUSTOMER':
      return t('readyEmail.notice.BLOCKED_NO_CUSTOMER')
    case 'BLOCKED_EMAIL_NOT_CONFIRMED':
      return t('readyEmail.notice.BLOCKED_EMAIL_NOT_CONFIRMED')
    case 'BLOCKED_EMAIL_MISSING':
      return t('readyEmail.notice.BLOCKED_EMAIL_MISSING')
    case 'BLOCKED_EMAIL_INVALID':
      return t('readyEmail.notice.BLOCKED_EMAIL_INVALID')
    case 'BLOCKED_VEHICLE_INCOMPLETE':
      return t('readyEmail.notice.BLOCKED_VEHICLE_INCOMPLETE')
    case 'BLOCKED_SELLER_INCOMPLETE':
      return t('readyEmail.notice.BLOCKED_SELLER_INCOMPLETE')
    case 'NOT_QUEUED':
      return t('readyEmail.notice.NOT_QUEUED')
    case 'QUEUED':
      return t('readyEmail.notice.QUEUED')
    case 'SENT':
      return t('readyEmail.notice.SENT')
    case 'FAILED':
      return t('readyEmail.notice.FAILED')
    case 'SUPPRESSED':
      return t('readyEmail.notice.SUPPRESSED')
    default:
      return t('readyEmail.notice.unknown')
  }
}

export interface ReadyEmailCustomer {
  id: string
  email?: string | null
}

function ResendButton({ pending, onClick }: { pending: boolean; onClick: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={pending} onClick={onClick}>
      {pending ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          {t('readyEmail.resending')}
        </>
      ) : (
        t('readyEmail.resend')
      )}
    </Button>
  )
}

function FixAction({
  code,
  customer,
  resendPending,
  onResend,
  onConfirm,
}: {
  code: WorkshopReadyEmailNotice['code']
  customer: ReadyEmailCustomer | null
  resendPending: boolean
  onResend: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  const fix = readyEmailFix(code)
  if (fix === 'RESEND') return <ResendButton pending={resendPending} onClick={onResend} />
  if (fix === 'CONFIRM_EMAIL' && customer) {
    return (
      <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={onConfirm}>
        {t('readyEmail.confirmEmail')}
      </Button>
    )
  }
  if (fix === 'ADD_EMAIL' && customer) {
    return (
      <Button asChild size="sm" variant="outline" className="min-h-11">
        <Link to={`/customers/${customer.id}`}>{t('readyEmail.addEmail')}</Link>
      </Button>
    )
  }
  if (fix === 'SELLER_SETTINGS') {
    return (
      <Button asChild size="sm" variant="outline" className="min-h-11">
        <Link to="/settings/legal-entities">{t('readyEmail.sellerSettings')}</Link>
      </Button>
    )
  }
  return null
}

export function WorkshopReadyEmailNotice({
  orderId,
  notice,
  customer = null,
}: {
  orderId: string
  notice: WorkshopReadyEmailNotice | null | undefined
  customer?: ReadyEmailCustomer | null
}) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: workshopCommunicationKeys.order(orderId),
    })
    await queryClient.invalidateQueries({
      queryKey: ['workshop', 'orders', orderId],
    })
  }, [queryClient, orderId])
  const resend = useMutation({
    mutationFn: () => resendWorkshopReadyEmail(orderId),
    onSuccess: async () => {
      toast.success(t('readyEmail.resendSuccess'))
      await refresh()
    },
    onError: (error: unknown) => {
      toast.error(getErrorMessage(error, t('readyEmail.resendError')))
    },
  })
  const { mutate: resendMutate } = resend
  const [phonePending, setPhonePending] = useState(false)
  const recordPhone = useCallback(async () => {
    setPhonePending(true)
    try {
      await recordWorkshopReadyPhoneInformed(orderId)
      toast.success(t('readyEmail.phoneSuccess'))
      await refresh()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('readyEmail.phoneError')))
    } finally {
      setPhonePending(false)
    }
  }, [orderId, refresh, t])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const access = useAccess()
  const navigate = useNavigate()
  const actions = useMemo(() => createWorkOrderReadyEmailActions(t), [t])
  const actionRecord = useMemo<WorkOrderReadyEmailActionRecord | null>(
    () => (notice ? { orderId, noticeCode: notice.code } : null),
    [notice, orderId],
  )
  const runContext = useMemo<WorkOrderReadyEmailActionContext>(
    () => ({
      navigate,
      page: {
        confirmEmail: () => setConfirmOpen(true),
        phoneInformed: () => void recordPhone(),
        resend: () => void resendMutate(),
      },
    }),
    [navigate, recordPhone, resendMutate],
  )
  useRegistryActionParam(actions, actionRecord, runContext, access)

  if (!notice || notice.code === 'NOT_APPLICABLE') {
    return null
  }

  return (
    <Alert variant={isReadyEmailProblem(notice.code) ? 'destructive' : 'default'}>
      <Mail className="h-4 w-4" />
      <AlertTitle as="h3">{t('readyEmail.title')}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{noticeText(t, notice.code)}</p>
        <div className="flex flex-wrap gap-2">
          <FixAction
            code={notice.code}
            customer={customer}
            resendPending={resend.isPending}
            onResend={() => void resend.mutate()}
            onConfirm={() => setConfirmOpen(true)}
          />
          {canRecordPhoneInformed(notice.code) ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={phonePending}
              onClick={() => void recordPhone()}
            >
              {t('readyEmail.phoneInformed')}
            </Button>
          ) : null}
        </div>
        {notice.code === 'QUEUED' ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            {t('readyEmail.queued')}
          </p>
        ) : null}
        {notice.code === 'SENT' ? (
          <p className="flex items-center gap-2 text-xs text-success">
            <AlertTriangle className="h-3 w-3 opacity-0" aria-hidden="true" />
            {t('readyEmail.sent')}
          </p>
        ) : null}
      </AlertDescription>
      <ReadyEmailConfirmDialog
        open={confirmOpen}
        customer={customer}
        onOpenChange={setConfirmOpen}
        onCustomerUpdated={refresh}
        onConfirmed={async () => {
          await resendWorkshopReadyEmail(orderId)
          toast.success(t('readyEmail.resendSuccess'))
          await refresh()
        }}
      />
    </Alert>
  )
}
