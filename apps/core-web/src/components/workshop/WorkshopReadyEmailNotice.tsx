import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { resendWorkshopReadyEmail, type WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'
import { workshopKeys } from '@/api/workshop'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { SIDE_ACTION, SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
    <Button type="button" size="sm" variant="outline" className={SIDE_ACTION} disabled={pending} onClick={onClick}>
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

/** One card of the side column; the text says what happened, not that there is a card. */
function NoticeCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation('workshop')
  return (
    <Card data-testid="order-ready-email-card">
      <SideCardHeader title={t('readyEmail.title')} compact />
      <SideCardContent compact empty={false} className="space-y-2 text-sm">
        {children}
      </SideCardContent>
    </Card>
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
    <Button type="button" size="sm" variant="outline" className={SIDE_ACTION} disabled={pending} onClick={onClick}>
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
      <Button type="button" size="sm" variant="outline" className={SIDE_ACTION} onClick={onConfirm}>
        {t('readyEmail.confirmEmail')}
      </Button>
    )
  }
  if (fix === 'ADD_EMAIL' && customer) {
    return (
      <Button asChild size="sm" variant="outline" className={SIDE_ACTION}>
        <Link to={`/customers/${customer.id}`}>{t('readyEmail.addEmail')}</Link>
      </Button>
    )
  }
  if (fix === 'SELLER_SETTINGS') {
    return (
      <Button asChild size="sm" variant="outline" className={SIDE_ACTION}>
        <Link to="/settings/legal-entities">{t('readyEmail.sellerSettings')}</Link>
      </Button>
    )
  }
  return null
}

/** Sends the ready notice again; afterwards the order and its messages are read anew. */
function useReadyEmailResend(orderId: string) {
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
    mutationKey: [...workshopKeys.order(orderId), 'ready-email-resend'],
    mutationFn: () => resendWorkshopReadyEmail(orderId),
    onSuccess: async () => {
      toast.success(t('readyEmail.resendSuccess'))
      await refresh()
    },
    onError: (error: unknown) => {
      toast.error(getErrorMessage(error, t('readyEmail.resendError')))
    },
  })
  return { refresh, resend }
}

/** The steps of the notice as actions of the page, also through `?action=`. */
function useReadyEmailActionParam({
  orderId,
  notice,
  confirmEmail,
  recordPhone,
  resend,
}: {
  orderId: string
  notice: WorkshopReadyEmailNotice | null | undefined
  confirmEmail: () => void
  recordPhone: ReturnType<typeof useReadyPhoneInformed>['record']
  resend: () => void
}) {
  const { t } = useTranslation('workshop')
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
        confirmEmail,
        phoneInformed: () => void recordPhone(),
        resend: () => void resend(),
      },
    }),
    [navigate, confirmEmail, recordPhone, resend],
  )
  useRegistryActionParam(actions, actionRecord, runContext, access)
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
  const { refresh, resend } = useReadyEmailResend(orderId)
  const { pending: phonePending, record: recordPhone } = useReadyPhoneInformed(orderId, refresh)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const confirmEmail = useCallback(() => setConfirmOpen(true), [])
  useReadyEmailActionParam({ orderId, notice, confirmEmail, recordPhone, resend: resend.mutate })

  if (!notice || notice.code === 'NOT_APPLICABLE') {
    return null
  }

  if (notice.phone_informed_at) {
    return (
      <NoticeCard>
        <p>{phoneInformedText(t, notice.phone_informed_at)}</p>
      </NoticeCard>
    )
  }

  return (
    <NoticeCard>
        <p className={isReadyEmailDeliveryError(notice.code) ? 'text-destructive' : 'text-muted-foreground'}>{noticeText(t, notice.code)}</p>
        <div className="flex flex-wrap gap-2">
          <FixAction
            code={notice.code}
            customer={customer}
            resendPending={resend.isPending}
            onResend={() => void resend.mutate()}
            onConfirm={confirmEmail}
          />
          <PhoneInformedButton code={notice.code} pending={phonePending} onClick={() => void recordPhone()} />
        </div>
        <DeliveryStatusLine code={notice.code} />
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
    </NoticeCard>
  )
}
