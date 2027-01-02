import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import { formatCurrency } from '@/lib/utils'
import { useMainActionShortcut } from '@/components/document/use-main-action-shortcut'
import { DocumentTotalsBar, type DocumentTotalLine, type DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'
import { useAmountDue } from '@/pages/sales-orders/use-amount-due'
import type { Outstanding } from '@/pages/sales-orders/sales-order-main-action'
import { StatusBadge } from '@/components/status/StatusBadge'
import {
  CheckoutInvoiceMainAction,
  CheckoutSummary,
  hasOpenInvoiceStep,
  type CheckoutActionBindingProps,
  type CheckoutSummaryProps,
} from "./CheckoutSummary";
import { CheckoutDraftBlockReason } from "./CheckoutDraftBlockReason";
import type { DraftBlockReason } from "../hooks/useWorkshopCheckout.logic";
import { CheckoutOverrunHint } from "./CheckoutOverrunHint";
import { CheckoutApprovalLimitHint } from "./CheckoutApprovalLimitHint";
import { CheckoutShopSuppliesError } from "./CheckoutShopSupplies";
import { WorkOrderDetailActionButton } from "./WorkOrderDetailActionButton";
import { checkoutRounding, checkoutVatBuckets, formatCheckoutAmount, type CheckoutFixedTotals } from "./checkout-vat";
import { CheckoutVatRatesError } from "./CheckoutVatRatesError";
import { InvoiceIssueBlockControl } from "./InvoiceIssueBlockControl";
import { PayerReferenceIssueControl, type PayerReferenceMissing } from "./PayerReferenceIssueControl";
import type { CustomerBlockOverridePayload } from "@/components/customers/CustomerBlockOverrideControl";

export interface CheckoutFooterProps extends CheckoutSummaryProps {
  isCheckoutOpen: boolean;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  onClose: () => void;
  customerBlockLevel?: string | null;
  customerBlockReason?: string | null;
  onIssueOverrideChange?: (payload: CustomerBlockOverridePayload | undefined) => void;
  overrideKey?: string;
  /** AUT-4588: numbers the payer asks for that the order lacks. */
  payer?: { missing: PayerReferenceMissing; onReasonChange: (reason: string) => void };
  draftBlockReason?: DraftBlockReason | null;
  /** Server totals of an issued invoice; the footer then shows them instead of the live checkout totals (AUT-2632). */
  fixedTotals?: CheckoutFixedTotals | null;
  /** Set while the VAT rates could not be loaded (AUT-4343). */
  onRetryVatRates?: () => void;
  /** AUT-4048: the shop supplies preview could not be loaded. */
  shopSuppliesError?: boolean;
  onRetryShopSupplies?: () => void;
  /** AUT-4046: a discount field was left; store it on the draft. */
  onCommitDiscounts?: () => void;
}

type FooterT = TFunction<['workshop', 'sales']>

type FooterSummaryProps = CheckoutSummaryProps &
  CheckoutActionBindingProps &
  Pick<CheckoutFooterProps, 'onCommitDiscounts' | 'payer'>

/** The rounding line below VAT, only when net + VAT do not add up to gross. */
function roundingLines(t: FooterT, net: number, tax: number, gross: number): DocumentTotalLine[] {
  const rounding = checkoutRounding(net, tax, gross)
  if (rounding === null) return []
  return [{ id: 'rounding', label: t('checkout.totals.rounding'), text: formatCurrency(rounding), testId: 'checkout-rounding' }]
}

type TotalLines = { net: DocumentTotalLine; vat: DocumentTotalLine[]; gross: DocumentTotalLine }

function singleVatLine(t: FooterT, text: string): DocumentTotalLine[] {
  return [{ id: 'vat', label: t('sales:orders.create.columns.tax'), text, testId: 'checkout-vat' }]
}

function vatLines(t: FooterT, buckets: CheckoutFixedTotals['vat'], taxTotal: number): DocumentTotalLine[] {
  if (!buckets) return singleVatLine(t, formatCheckoutAmount(taxTotal))
  return buckets.map((bucket) => ({
    id: String(bucket.rate),
    label: t('sales:orders.totals.tax', { rate: bucket.rate }),
    text: formatCurrency(bucket.tax),
    testId: `checkout-vat-${bucket.rate}`,
  }))
}

function totalLines(t: FooterT, grossLabel: string, net: string, vat: DocumentTotalLine[], gross: string): TotalLines {
  return {
    net: { id: 'net', label: t('checkout.totals.net'), text: net, testId: 'checkout-net' },
    vat,
    gross: { id: 'gross', label: grossLabel, text: gross, testId: 'checkout-gross' },
  }
}

/** The live totals of the billing table, with the VAT split per rate where the rates add up. */
function liveTotals(summaryProps: FooterSummaryProps): CheckoutFixedTotals {
  const { net, tax, gross, shopSupplies } = summaryProps.totals
  return { net, tax, gross, vat: checkoutVatBuckets(summaryProps.groupedCheckoutTasks, tax, shopSupplies) }
}

/** Net, VAT (per rate where the rates add up, else one line) and gross; an issued invoice's own server totals win. */
function footerTotalLines(
  t: FooterT,
  summaryProps: FooterSummaryProps,
  fixedTotals: CheckoutFixedTotals | null | undefined,
): TotalLines {
  const view = summaryProps.costBearers
  const grossLabel = t('costBearers.customerPays')
  // With several payers only the customer's amount is shown, never the order total (AUT-4047).
  if (view && view.status !== 'ready') {
    const text = view.status === 'loading' ? '…' : '–'
    return totalLines(t, grossLabel, text, singleVatLine(t, text), text)
  }
  const totals = view?.customer ?? fixedTotals ?? liveTotals(summaryProps)
  const vat = [...vatLines(t, totals.vat, totals.tax), ...roundingLines(t, totals.net, totals.tax, totals.gross)]
  const lines = totalLines(t, grossLabel, formatCurrency(totals.net), vat, formatCheckoutAmount(totals.gross))
  // The task table above lists the work of every payer, so the net amount says whose part it is.
  return view ? { ...lines, net: { ...lines.net, label: t('checkout.totals.netCustomer') } } : lines
}

/** What the customer pays; null while their share is not known. */
function customerGross(summaryProps: FooterSummaryProps, fixedTotals: CheckoutFixedTotals | null | undefined): number | null {
  const view = summaryProps.costBearers
  if (view && view.status !== 'ready') return null
  return (view?.customer ?? fixedTotals ?? summaryProps.totals).gross
}

/** AUT-4826: nothing is to pay on a cancelled order; only a received down payment stays, as credit. */
function receivedCredit(due: DocumentTotalsBarProps['due']): DocumentTotalsBarProps['due'] {
  const lines = due?.lines.filter((line) => line.id === 'paid') ?? []
  return due && lines.length > 0 ? { ...due, lines } : undefined
}

/** The amounts of the bar. */
function useFooterAmounts(
  t: FooterT,
  props: FooterSummaryProps & Pick<CheckoutFooterProps, 'fixedTotals'>,
  outstanding: Outstanding,
): Pick<DocumentTotalsBarProps, 'net' | 'vat' | 'gross' | 'due'> {
  const { fixedTotals } = props
  const { id, status } = props.actionBinding.record
  const cancelled = status === 'CANCELLED'
  const { due, state } = useAmountDue({ source: { workshopOrderId: id }, gross: cancelled ? 0 : customerGross(props, fixedTotals), outstanding })
  if (cancelled) return { due: receivedCredit(due) }
  const { net, vat, gross } = footerTotalLines(t, props, fixedTotals)
  return { net, vat, gross: state ? { ...gross, badge: <StatusBadge status={state} label={state === 'OPEN' ? t('sales:orders.totals.unpaid') : undefined} /> } : gross, due }
}

/** The first reason the invoice cannot be created or issued; it stands under the main action. */
function issueBlockOf(draftBlockReason: DraftBlockReason | null | undefined, summaryProps: FooterSummaryProps) {
  return draftBlockReason?.step === 'issue' || draftBlockReason?.kind === 'noLines'
    ? draftBlockReason.kind
    : summaryProps.issueBlocked
}

type FooterProps = CheckoutFooterProps & CheckoutActionBindingProps

/** The expanded checkout: the summary with, below its title, the customer block and why a draft is blocked. */
function CheckoutPanel(props: FooterProps) {
  const { customerBlockLevel, onIssueOverrideChange, overrideKey } = props
  return (
    // Focus events bubble: leaving a discount field (the summary's only inputs) stores the discounts.
    <div className="border-t px-4 pb-6 pt-4 md:px-6" onBlur={(event) => event.target.matches('[data-checkout-discount]') && props.onCommitDiscounts?.()}>
      <CheckoutSummary
        {...props}
        notices={
          <>
            {onIssueOverrideChange ? (
              <InvoiceIssueBlockControl
                key={overrideKey ?? customerBlockLevel ?? 'block'}
                blockLevel={customerBlockLevel}
                blockReason={props.customerBlockReason}
                onChange={onIssueOverrideChange}
              />
            ) : null}
            <PayerReferenceIssueControl key={overrideKey} {...props.payer} />
            <CheckoutDraftBlockReason
              reason={props.draftBlockReason}
              onOpenTask={props.onReopenTask}
              actionBinding={props.actionBinding}
            />
          </>
        }
      />
    </div>
  )
}

/** What the amounts need to be read right: failed reads and what goes beyond the approval. */
function FooterHints({ hideOverrun, ...props }: FooterProps & { hideOverrun: boolean }) {
  const record = props.actionBinding.record
  return (
    <>
      <CheckoutVatRatesError fixedTotals={props.fixedTotals} liveTax={props.totals.tax} onRetry={props.onRetryVatRates} />
      <CheckoutShopSuppliesError failed={props.shopSuppliesError} onRetry={props.onRetryShopSupplies} />
      {hideOverrun ? null : <CheckoutOverrunHint orderId={record.id} orderStatus={record.status} />}
      <CheckoutApprovalLimitHint check={record.approvalLimit} orderStatus={record.status} />
    </>
  )
}

/** The one main action: in the open billing the step of its invoice, else the given one, else the checkout. */
function FooterMainAction({ primaryAction, ...props }: FooterProps & { primaryAction?: ReactNode }) {
  const { isCheckoutOpen, actionBinding } = props
  if (isCheckoutOpen && hasOpenInvoiceStep(props)) {
    return <CheckoutInvoiceMainAction {...props} issueBlocked={issueBlockOf(props.draftBlockReason, props)} />
  }
  if (!isCheckoutOpen && primaryAction !== undefined) return primaryAction
  return (
    <WorkOrderDetailActionButton
      binding={actionBinding}
      actionId={
        isWorkOrderInvoiceOpenable(actionBinding.record) ? ENTITY_ACTION_IDS.workOrderOpenInvoice : ENTITY_ACTION_IDS.workOrderCheckout
      }
      page={{ toggleCheckout: props.onPrimaryAction }}
      variant="default"
      size="lg"
      showIcon={false}
      label={props.primaryActionLabel}
      className="max-md:min-h-11 max-md:px-4"
    />
  )
}

/**
 * Sticky footer of the work order (`DocumentTotalsBar`): net, VAT per rate, gross, the over-approval hint and the ONE
 * primary action of the page: the given one, else the checkout; while that is open, creating or issuing the invoice. Ctrl+Enter
 * presses it.
 */
export function CheckoutFooter({ primaryAction, issuedActions, reason, overApprovalInReason = false, netStands, outstanding = 'none', ...props }: FooterProps & {
  /** The main action of the order; undefined: the checkout. Null: nothing to do here, or not known yet. */
  primaryAction?: ReactNode
  /** AUT-4065: print, mail and payment of the issued invoice. */
  issuedActions?: ReactNode
  /** What the order waits for, one short line below the main action. */
  reason?: string | null
  /** The reason names the extra cost, so the totals do not repeat it; beside the open billing there is no reason. */
  overApprovalInReason?: boolean
  /** The payer deducts the VAT: net stands out too. */
  netStands?: boolean
  /** What is open on the issued invoice of the customer. */
  outstanding?: Outstanding
}) {
  // The labels of the amounts are those of the sales order.
  const { t } = useTranslation(['workshop', 'sales'])
  const { isCheckoutOpen } = props
  const amounts = useFooterAmounts(t, props, outstanding)
  const mainRef = useMainActionShortcut()

  return (
    <DocumentTotalsBar
      id="order-checkout"
      label={t('checkout.totals.label')}
      expanded={isCheckoutOpen}
      compactOnPhone
      steadyReason
      netStands={netStands}
      secondaryRow={issuedActions}
      className="mt-auto"
      {...amounts}
      hint={
        props.actionBinding.record.status === 'CANCELLED' ? null : (
          <FooterHints {...props} hideOverrun={overApprovalInReason && !isCheckoutOpen} />
        )
      }
      primaryAction={
        <div ref={mainRef} className="flex min-h-10 items-center md:justify-end" data-testid="workshop-order-main-action">
          <FooterMainAction {...props} primaryAction={primaryAction} />
        </div>
      }
      disabledReason={{ id: 'workshop-order-main-reason', text: isCheckoutOpen ? null : reason }}
    >
      {isCheckoutOpen ? <CheckoutPanel {...props} /> : null}
    </DocumentTotalsBar>
  );
}
