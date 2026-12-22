import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { translateApiError } from '@/api/api-error'
import {
  fetchCheckInProtocolPdf,
  useSendCheckInProtocolEmail,
  useWorkshopCheckIn,
} from '@/api/workshop-check-in'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  createEmailCheckInProtocolAction,
  createPrintCheckInProtocolAction,
} from '@/features/actions/page-control-actions'
import { getErrorCode } from '@/lib/error-utils'

import { CheckInRegistryButton } from './CheckInRegistryButton'
import { printPdf } from './print-pdf'

const REASON_ID = 'check-in-protocol-email-reason'

type ProtocolOrder = {
  id: string
  order_number: string
  status: string
  customer?: { email?: string | null; contact_email_ok?: boolean } | null
}

/** Why the protocol cannot be mailed, as a `checkIn.protocol` key. */
function emailBlockerKey(customer: ProtocolOrder['customer']) {
  if (!customer) return 'noCustomer' as const
  if (!customer.email?.trim()) return 'noEmail' as const
  if (!customer.contact_email_ok) return 'unconfirmed' as const
  return null
}

function describeProtocolError(error: unknown, fallback: string): string {
  const code = getErrorCode(error)
  return code ? translateApiError({ response: { data: { code } } }) : fallback
}

function ProtocolActions({ order }: { order: ProtocolOrder }) {
  const { t } = useTranslation('workshop')
  const [printing, setPrinting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const send = useSendCheckInProtocolEmail()
  const blocker = emailBlockerKey(order.customer)
  const reason = blocker ? t(`checkIn.protocol.${blocker}`) : null
  const email = order.customer?.email?.trim() ?? ''

  const print = async () => {
    setPrinting(true)
    try {
      await printPdf(() => fetchCheckInProtocolPdf(order.id), `annahmeprotokoll-${order.order_number}.pdf`)
    } catch (error) {
      toast.error(describeProtocolError(error, t('checkIn.protocol.failed')))
    } finally {
      setPrinting(false)
    }
  }

  const sendNow = () =>
    send.mutate(order.id, {
      onSuccess: ({ sentTo }) => toast.success(t('checkIn.protocol.sent', { email: sentTo })),
      onError: (error) => toast.error(describeProtocolError(error, t('checkIn.protocol.failed'))),
    })

  return (
    <section
      className="flex flex-wrap items-start justify-between gap-3 rounded-md border bg-card px-4 py-3"
      aria-labelledby="check-in-protocol-title"
      data-testid="check-in-protocol"
    >
      <h2 id="check-in-protocol-title" className="flex min-h-11 items-center text-sm font-semibold">
        {t('checkIn.protocol.title')}
      </h2>
      <div className="flex flex-wrap items-start gap-2">
        <CheckInRegistryButton
          createAction={createPrintCheckInProtocolAction}
          recordId={order.id}
          enabled={!printing}
          onRun={() => void print()}
          variant="default"
          loading={printing}
          className="min-h-11"
          data-testid="check-in-protocol-print"
        />
        <div className="flex flex-col gap-1">
          <CheckInRegistryButton
            createAction={createEmailCheckInProtocolAction}
            recordId={order.id}
            enabled={!blocker && !send.isPending}
            onRun={() => setConfirmOpen(true)}
            variant="outline"
            loading={send.isPending}
            className="min-h-11"
            data-testid="check-in-protocol-email"
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          />
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('checkIn.protocol.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              {t('checkIn.protocol.confirmBody', { email })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t('checkIn.protocol.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="min-h-11" data-testid="check-in-protocol-email-confirm" onClick={sendNow}>
              {t('checkIn.protocol.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/**
 * The customer copy of the Annahme on the work order (AUT-3907): shown once the check-in is completed. A planned
 * order has no check-in yet, and members without the check-in read send no request.
 */
export function CheckInProtocolCard({ order }: { order: ProtocolOrder }) {
  const access = useAccess()
  const readable = can(access, 'workshop.check_in.read') && order.status !== 'SCHEDULED'
  const { data } = useWorkshopCheckIn(order.id, readable)
  if (!readable || data?.status !== 'COMPLETED') return null
  return <ProtocolActions order={order} />
}
