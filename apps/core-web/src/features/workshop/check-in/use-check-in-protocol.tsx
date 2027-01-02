import { useMemo, useState, type ReactNode } from 'react'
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
import type { MenuEntry } from '@/components/document/DocumentMoreMenu'
import {
  createEmailCheckInProtocolAction,
  createPrintCheckInProtocolAction,
} from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { getErrorCode } from '@/lib/error-utils'

import { printPdf } from './print-pdf'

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

/** One entry of an order menu that is a registry action, also in Cmd+K. */
export function useOrderDocumentEntry(
  createAction: typeof createPrintCheckInProtocolAction,
  orderId: string,
  { offered, enabled, note, onRun }: { offered: boolean; enabled: boolean; note?: string | null; onRun: () => void },
): MenuEntry[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const action = useMemo(() => createAction(t), [createAction, t])
  const definitions = useMemo(() => (offered ? [action] : []), [action, offered])
  const record = useMemo(() => ({ id: orderId, enabled }), [orderId, enabled])
  const run = useStableRun(onRun)
  const runContext = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)
  if (!offered || !action.isAllowed(access)) return []
  return [{ id: action.id, label: action.label, icon: action.icon, disabled: !enabled, danger: false, note, run }]
}

/**
 * The customer copy of the Annahme (AUT-3907) in the "Belege" of the work order: print and mail, once the check-in is
 * completed. A planned order has no check-in yet, and members without the check-in read send no request.
 */
export function useCheckInProtocol(order: ProtocolOrder): { entries: MenuEntry[]; dialog: ReactNode } {
  const { t } = useTranslation('workshop')
  const readable = can(useAccess(), 'workshop.check_in.read') && order.status !== 'SCHEDULED'
  const { data } = useWorkshopCheckIn(order.id, readable)
  const offered = readable && data?.status === 'COMPLETED'
  const [printing, setPrinting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const send = useSendCheckInProtocolEmail()
  const blocker = emailBlockerKey(order.customer)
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

  const printEntry = useOrderDocumentEntry(createPrintCheckInProtocolAction, order.id, {
    offered,
    enabled: !printing,
    onRun: () => void print(),
  })
  const mailEntry = useOrderDocumentEntry(createEmailCheckInProtocolAction, order.id, {
    offered,
    enabled: !blocker && !send.isPending,
    note: blocker ? t(`checkIn.protocol.${blocker}`) : null,
    onRun: () => setConfirmOpen(true),
  })
  const withTitle = (entries: MenuEntry[]) =>
    entries.map((entry) => ({ ...entry, label: `${t('checkIn.protocol.title')}: ${entry.label}` }))

  return { entries: [...withTitle(printEntry), ...withTitle(mailEntry)], dialog: offered ? (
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
  ) : null }
}
