import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Eraser, ReceiptText } from 'lucide-react'

import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import type { OpenLoanerFee } from '@/api/loaner-fees'
import { can } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { loanerBookingActionId } from './loaner-actions'
import { buildActionDialogHref } from './use-action-dialog-param'

export type LoanerFeesActionRecord = { id: string; fees: OpenLoanerFee[] }

export type LoanerFeeActionContext = {
  navigate: NavigateFunction
  /** Set on the loaner page; without them (palette) the action opens the page with `?action=<id>`. */
  invoiceLoanerFee?: (bookingId: string) => void | Promise<void>
  waiveLoanerFee?: (bookingId: string) => void
}

export type LoanerFeeActionDefinition = EntityActionDefinition<LoanerFeesActionRecord, LoanerFeeActionContext>

type Spec = {
  id: string
  label: string
  icon: LoanerFeeActionDefinition['icon']
  kind: 'run' | 'dialog'
  isAvailable: (fee: OpenLoanerFee) => boolean
  handler: (context: LoanerFeeActionContext) => ((bookingId: string) => void | Promise<void>) | undefined
}

function feeAction(t: TFunction<'workshop'>, spec: Spec): LoanerFeeActionDefinition {
  return {
    id: spec.id,
    kind: spec.kind,
    label: spec.label,
    icon: spec.icon,
    isAllowed: (access) => can(access, 'sales.order.invoice'),
    isEnabled: (record) => record.fees.some(spec.isAvailable),
    children: (record) =>
      record.fees.filter(spec.isAvailable).map(({ booking }) => {
        const id = loanerBookingActionId(spec.id, booking.id)
        return {
          id,
          label: t('registryActions.loanerBookingOption', {
            customer: getLoanerBookingCustomerLabel(booking),
            from: formatDateTime(booking.plannedFrom),
            to: formatDateTime(booking.plannedTo),
          }),
          run: (_record: LoanerFeesActionRecord, context: LoanerFeeActionContext) => {
            const handle = spec.handler(context)
            if (handle) void handle(booking.id)
            else context.navigate(buildActionDialogHref(APP_ROUTE_PATHS.workshopLoanerVehicles, id, ''))
          },
        }
      }),
    run: () => undefined,
  }
}

/** Bill or waive the loaner cost that is on no workshop order. */
export function createLoanerFeeActions(t: TFunction<'workshop'>): LoanerFeeActionDefinition[] {
  return [
    feeAction(t, {
      id: ENTITY_ACTION_IDS.loanerFeeInvoice,
      label: t('registryActions.loanerFeeInvoice'),
      icon: ReceiptText,
      kind: 'run',
      // Goodwill and warranty days are not the customer's to pay; further charges are.
      isAvailable: (fee) => fee.customerBillable,
      handler: (context) => context.invoiceLoanerFee,
    }),
    feeAction(t, {
      id: ENTITY_ACTION_IDS.loanerFeeWaive,
      label: t('registryActions.loanerFeeWaive'),
      icon: Eraser,
      kind: 'dialog',
      isAvailable: () => true,
      handler: (context) => context.waiveLoanerFee,
    }),
  ]
}
