import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useOrderCostBearers } from '@/api/order-cost-bearers'
import type { OrderCostBearerGroup, OrderCostBearerSummary, WorkshopOrder } from '@/api/types'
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
import { cn } from '@/lib/utils'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { PayerSettingsHint } from '@/components/workshop/PayerSettingsHint'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canCloseWorkOrderWithoutInvoice } from '@/features/actions/work-order-detail-actions'
import type { useInternalOrderClose } from '../hooks/useInternalOrderClose'
import { costBearerSignature, hasOtherCostBearers } from './cost-bearer-view'
import { WorkOrderDetailActionButton, type WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'

type Close = ReturnType<typeof useInternalOrderClose>

/** Who is billed: one entry per cost bearer with split invoicing, else the order's payer. */
function PayerList({ summary, payer }: { summary: OrderCostBearerSummary | undefined; payer: string | null }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const name = (group: OrderCostBearerGroup) => group.payer_names?.join(', ') || t('workshop:orderPayers.unknown')
  if (!summary?.split_invoicing) {
    return payer ? <span>{t('workshop:orderPayers.customer', { name: payer })}</span> : null
  }
  return (
    <>
      {summary.groups.map((group) => (
        <span key={group.cost_bearer}>
          {t('workshop:orderPayers.bearer', { bearer: t(`enums:costBearer.${group.cost_bearer}`), name: name(group) })}
        </span>
      ))}
      {summary.internal_net !== null ? <span>{t('workshop:costBearers.internal')}</span> : null}
    </>
  )
}

function OpenPoints({ summary }: { summary: OrderCostBearerSummary }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const missing = summary.groups.filter((group) => group.payer_missing)
  const noClaim = summary.warranty_lines_without_claim
  if (missing.length === 0 && noClaim === 0) return null
  return (
    <div data-testid="order-open-points">
      <p className="font-medium">{t('workshop:orderPayers.open')}</p>
      {missing.map((group) => (
        <p key={group.cost_bearer}>
          {t('workshop:orderPayers.missingFor', { bearer: t(`enums:costBearer.${group.cost_bearer}`) })}
        </p>
      ))}
      {missing.length > 0 ? <PayerSettingsHint /> : null}
      {noClaim > 0 ? <p>{t('workshop:orderPayers.noClaim', { count: noClaim })}</p> : null}
    </div>
  )
}

function CloseWithoutInvoice({ actionBinding, close }: { actionBinding: WorkOrderDetailActionBinding; close: Close }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <p>{t('orderPayers.onlyInternal')}</p>
      <WorkOrderDetailActionButton
        binding={actionBinding}
        actionId={ENTITY_ACTION_IDS.workOrderCloseWithoutInvoice}
        page={{ requestCloseWithoutInvoice: close.request }}
        variant="outline"
        className="min-h-11"
      />
      <AlertDialog open={close.isOpen} onOpenChange={close.setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('orderPayers.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('orderPayers.confirmBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t('orderPayers.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              disabled={close.isPending}
              onClick={(event) => {
                event.preventDefault()
                void close.confirm()
              }}
            >
              {t('orderPayers.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * What the summary shows, `null` while there is nothing to say. Only an order with another cost bearer needs the
 * server's split; else the order itself names its payer.
 */
function usePayers(order: WorkshopOrder) {
  const open = isAwaitingInvoice(order, canOpenBackOfficeDetail(useAccess()))
  const split = open && hasOtherCostBearers(order)
  const { data } = useOrderCostBearers(order.id, split ? costBearerSignature(order, null) : '', split)
  if (split) return data?.groups ? { summary: data, payer: payerNameOf(order) } : null
  const payer = open && order.status === 'COMPLETED' ? payerNameOf(order) : null
  return payer ? { summary: undefined, payer } : null
}

function isAwaitingInvoice(order: WorkshopOrder, canRead: boolean) {
  return canRead && order.status !== 'INVOICED' && order.status !== 'CANCELLED'
}

function payerNameOf(order: WorkshopOrder) {
  const billTo = order.bill_to_customer_id ? order.bill_to_customer : order.customer
  return billTo ? getCustomerDisplayName(billTo) || null : null
}

/** AUT-3911: before billing, the order says who pays and what is still open. */
export function OrderPayerSummary({
  order,
  actionBinding,
  close,
}: {
  order: WorkshopOrder
  actionBinding: WorkOrderDetailActionBinding
  close: Close
}) {
  const { t } = useTranslation('workshop')
  const payers = usePayers(order)
  if (!payers) return null
  const { summary, payer } = payers
  const split = summary?.split_invoicing === true
  return (
    <section
      aria-label={t('orderPayers.label')}
      data-testid="order-payer-summary"
      className="space-y-2 rounded-lg border bg-card p-4 text-sm break-words"
    >
      <p className={cn('flex gap-x-4 gap-y-1', split ? 'flex-col' : 'flex-wrap')}>
        {/* With several payers the payer card above says "split"; its title is not repeated. */}
        {split ? null : <span className="font-semibold">{t('orderPayers.label')}</span>}
        <PayerList summary={summary} payer={payer} />
      </p>
      {summary ? <OpenPoints summary={summary} /> : null}
      {summary?.split_invoicing && canCloseWorkOrderWithoutInvoice(actionBinding.record) ? (
        <CloseWithoutInvoice actionBinding={actionBinding} close={close} />
      ) : null}
    </section>
  )
}
