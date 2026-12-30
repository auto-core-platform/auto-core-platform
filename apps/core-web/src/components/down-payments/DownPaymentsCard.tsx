import { useId, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments, type DownPayment, type DownPaymentSource } from '@/api/down-payments'
import { Badge } from '@/components/ui/badge'
import { SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { Card } from '@/components/ui/card'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { createDownPaymentRequestAction } from '@/features/actions/down-payment-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { DownPaymentDialog } from './DownPaymentDialog'

const NO_RECORD = {}
const COMPACT_REQUEST = {
  label: '',
  icon: Plus,
  iconClassName: 'mr-0',
  variant: 'ghost',
  size: 'icon',
  className: 'size-8 shrink-0 pointer-coarse:size-11',
} as const

function DownPaymentRow({ payment }: { payment: DownPayment }) {
  const { t } = useTranslation('sales')
  return (
    <li className="space-y-1 border-b pb-2 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
          to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', payment.invoiceId)}
        >
          {payment.number}
        </Link>
        <Badge variant={payment.status === 'OPEN' ? 'destructive' : 'secondary'}>
          {t(`downPayments.status.${payment.status}`, { number: payment.deductedOnNumber ?? '' })}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t('downPayments.amounts', {
          gross: formatCurrency(Number(payment.gross)),
          net: formatCurrency(Number(payment.net)),
          tax: formatCurrency(Number(payment.tax)),
        })}
      </p>
    </li>
  )
}

function DownPaymentList({ payments, error }: { payments?: DownPayment[]; error: Error | null }) {
  const { t } = useTranslation('sales')
  return (
    <>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(error, t('downPayments.loadFailed'))}
        </p>
      ) : null}
      {payments && payments.length === 0 ? <p className="text-sm text-muted-foreground">{t('downPayments.empty')}</p> : null}
      <ul className="space-y-2">
        {payments?.map((payment) => <DownPaymentRow key={payment.id} payment={payment} />)}
      </ul>
      {payments?.some((payment) => payment.status === 'OPEN') ? (
        <p className="text-sm text-muted-foreground">{t('downPayments.openHint')}</p>
      ) : null}
    </>
  )
}

type DownPaymentsCardProps = {
  source: DownPaymentSource
  /** False where the order can no longer take one, or on the invoice draft that deducts them. */
  canRequest: boolean
  heldDeposit?: string | null
  /** Why the order takes none right now; the button stays, disabled, with this line under it. */
  blockedReason?: string
  /** In a narrow side column: without down payments only the line that asks for one. */
  compact?: boolean
}

/** AUT-3338: the down payment invoices of an order, and the button that asks for one. */
export function DownPaymentsCard(props: DownPaymentsCardProps) {
  // The card sits on pages whose routes do not load `sales` (AUT-4730), so it loads its own texts.
  return (
    <LazyNamespaceContentGate namespaces={['sales']}>
      <DownPaymentsContent {...props} />
    </LazyNamespaceContentGate>
  )
}

/** Beside a document the button is a sign with a name, on a page of its own it shows its text. */
function requestLook(label: string, compact: boolean) {
  return compact ? { ...COMPACT_REQUEST, 'aria-label': label, title: label } : { className: 'min-h-11' }
}

/** The request action, published to Cmd+K; its reason line shows only where the button does. */
function useRequestAction(canRequest: boolean, blockedReason: string | undefined, access: Access) {
  const { t } = useTranslation('sales')
  const [open, setOpen] = useState(false)
  const reasonId = useId()
  const action = useMemo(() => createDownPaymentRequestAction(t, blockedReason), [t, blockedReason])
  const published = useMemo(() => (canRequest ? [action] : []), [action, canRequest])
  const context = useMemo(() => ({ openRequest: () => setOpen(true) }), [])
  usePublishPageActions(published, NO_RECORD, context, access)
  const reason = canRequest && action.isAllowed(access) ? blockedReason : undefined
  return { action, context, open, setOpen, reasonId, reason }
}

function DownPaymentsContent({ source, canRequest, heldDeposit, blockedReason, compact = false }: DownPaymentsCardProps) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const allowed = can(access, 'invoice.read')
  const { data, error } = useDownPayments(source, allowed)
  const request = useRequestAction(canRequest, blockedReason, access)
  const { action } = request

  // Beside a document an empty card needs at least its button.
  const mayRequest = canRequest && (!compact || action.isAllowed(access))
  const isEmpty = !data?.length
  if (!allowed || (isEmpty && !mayRequest)) return null

  return (
    <Card data-testid="down-payments">
      <SideCardHeader title={t('downPayments.title')} compact={compact}>
        {canRequest ? (
          <RegistryActionButton
            action={action}
            record={NO_RECORD}
            runContext={request.context}
            access={access}
            {...requestLook(action.label, compact)}
            aria-describedby={disabledReasonDescribedBy(request.reasonId, request.reason)}
          />
        ) : null}
      </SideCardHeader>
      <SideCardContent compact={compact} empty={data?.length === 0} className="space-y-2">
        <DisabledReason id={request.reasonId} reason={request.reason} />
        <DownPaymentList payments={data} error={error} />
      </SideCardContent>
      <DownPaymentDialog
        open={request.open}
        onClose={() => request.setOpen(false)}
        source={source}
        heldDeposit={heldDeposit}
      />
    </Card>
  )
}
