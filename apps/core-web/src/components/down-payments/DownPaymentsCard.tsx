import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments, type DownPayment, type DownPaymentSource } from '@/api/down-payments'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createDownPaymentRequestAction } from '@/features/actions/down-payment-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { cn, formatCurrency } from '@/lib/utils'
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

function DownPaymentsContent({ source, canRequest, heldDeposit, compact = false }: DownPaymentsCardProps) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const allowed = can(access, 'invoice.read')
  const { data, error } = useDownPayments(source, allowed)
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createDownPaymentRequestAction(t), [t])
  const published = useMemo(() => (canRequest ? [action] : []), [action, canRequest])
  const context = useMemo(() => ({ openRequest: () => setOpen(true) }), [])
  usePublishPageActions(published, NO_RECORD, context, access)

  if (!allowed || (!canRequest && !data?.length)) return null

  return (
    <Card data-testid="down-payments">
      <CardHeader className={cn('flex flex-row flex-wrap items-center justify-between gap-2 space-y-0', compact && 'flex-nowrap px-4 py-2')}>
        <CardTitle className={compact ? 'text-sm font-semibold' : 'text-base'}>{t('downPayments.title')}</CardTitle>
        {canRequest ? (
          <RegistryActionButton
            action={action}
            record={NO_RECORD}
            runContext={context}
            access={access}
            {...(compact ? COMPACT_REQUEST : { className: 'min-h-11' })}
            aria-label={compact ? action.label : undefined}
            title={compact ? action.label : undefined}
          />
        ) : null}
      </CardHeader>
      <CardContent className={cn('space-y-2', compact && 'px-4 pb-3', compact && data?.length === 0 && 'hidden')}>
        <DownPaymentList payments={data} error={error} />
      </CardContent>
      <DownPaymentDialog
        open={open}
        onClose={() => setOpen(false)}
        source={source}
        heldDeposit={heldDeposit}
      />
    </Card>
  )
}
