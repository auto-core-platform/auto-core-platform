import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { resendWorkshopReadyEmail, type WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'
import { workshopKeys } from '@/api/workshop'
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
import { useReadyPhoneInformed } from './use-ready-phone-informed'
import { ReadyEmailConfirmDialog } from './ReadyEmailConfirmDialog'
import {
  canRecordPhoneInformed,
  isReadyEmailDeliveryError,
  noticeText,
  pendingNoticeCode,
  phoneInformedText,
  readyEmailFix,
} from './ready-email-actions'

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

function alertVariant(code: WorkshopReadyEmailNotice['code']) {
  return isReadyEmailDeliveryError(code) ? 'destructive' : 'default'
}

function PhoneInformedAlert({ at }: { at: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Alert>
      <Mail className="h-4 w-4" />
      <AlertTitle as="h3">{t('readyEmail.title')}</AlertTitle>
      <AlertDescription>
        <p>{phoneInformedText(t, at)}</p>
      </AlertDescription>
    </Alert>
  )
}

function PhoneInformedButton({
  code,
  pending,
  onClick,
}: {
  code: WorkshopReadyEmailNotice['code']
  pending: boolean
  onClick: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!canRecordPhoneInformed(code)) return null
  return (
    <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={pending} onClick={onClick}>
      {t('readyEmail.phoneInformed')}
    </Button>
  )
}

function DeliveryStatusLine({ code }: { code: WorkshopReadyEmailNotice['code'] }) {
  const { t } = useTranslation('workshop')
  if (code === 'QUEUED') {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {t('readyEmail.queued')}
      </p>
    )
  }
  if (code === 'SENT') {
    return (
      <p className="flex items-center gap-2 text-xs text-success">
        <AlertTriangle className="h-3 w-3 opacity-0" aria-hidden="true" />
        {t('readyEmail.sent')}
      </p>
    )
  }
  return null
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
      queryKey: workshopKeys.order(orderId),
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
  const { pending: phonePending, record: recordPhone } = useReadyPhoneInformed(orderId, refresh)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const access = useAccess()
  const navigate = useNavigate()
  const actions = useMemo(() => createWorkOrderReadyEmailActions(t), [t])
  const actionRecord = useMemo<WorkOrderReadyEmailActionRecord | null>(
    () => (notice ? { orderId, noticeCode: pendingNoticeCode(notice) } : null),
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

  if (notice.phone_informed_at) {
    return <PhoneInformedAlert at={notice.phone_informed_at} />
  }

  return (
    <Alert variant={alertVariant(notice.code)}>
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
          <PhoneInformedButton code={notice.code} pending={phonePending} onClick={() => void recordPhone()} />
        </div>
        <DeliveryStatusLine code={notice.code} />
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
