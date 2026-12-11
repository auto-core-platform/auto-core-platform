import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { resendWorkshopReadyEmail, type WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

const BLOCKED_CODES = new Set([
  'BLOCKED_NO_CUSTOMER',
  'BLOCKED_EMAIL_NOT_CONFIRMED',
  'BLOCKED_EMAIL_MISSING',
  'BLOCKED_EMAIL_INVALID',
  'BLOCKED_VEHICLE_INCOMPLETE',
  'BLOCKED_SELLER_INCOMPLETE',
  'NOT_QUEUED',
  'FAILED',
])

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

export function WorkshopReadyEmailNotice({
  orderId,
  notice,
}: {
  orderId: string
  notice: WorkshopReadyEmailNotice | null | undefined
}) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const resend = useMutation({
    mutationFn: () => resendWorkshopReadyEmail(orderId),
    onSuccess: async () => {
      toast.success(t('readyEmail.resendSuccess'))
      await queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) })
      await queryClient.invalidateQueries({ queryKey: ['workshop', 'orders', orderId] })
    },
    onError: () => {
      toast.error(t('readyEmail.resendError'))
    },
  })

  if (!notice || notice.code === 'NOT_APPLICABLE') {
    return null
  }

  const showResend = BLOCKED_CODES.has(notice.code)

  return (
    <Alert variant={showResend ? 'destructive' : 'default'}>
      <Mail className="h-4 w-4" />
      <AlertTitle as="h3">{t('readyEmail.title')}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{noticeText(t, notice.code)}</p>
        {showResend ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resend.isPending}
            onClick={() => void resend.mutate()}
          >
            {resend.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                {t('readyEmail.resending')}
              </>
            ) : (
              t('readyEmail.resend')
            )}
          </Button>
        ) : null}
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
    </Alert>
  )
}
