import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import { formatCurrency } from '@/lib/utils'
import { useMainActionShortcut } from '@/components/document/use-main-action-shortcut'
import { DocumentTotalsBar, type DocumentTotalLine } from '@/components/document/DocumentTotalsBar'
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
  return totalLines(t, grossLabel, formatCurrency(totals.net), vat, formatCheckoutAmount(totals.gross))
}

/** What the customer pays; null while their share is not known. */
function customerGross(summaryProps: FooterSummaryProps, fixedTotals: CheckoutFixedTotals | null | undefined): number | null {
  const view = summaryProps.costBearers
  if (view && view.status !== 'ready') return null
  return (view?.customer ?? fixedTotals ?? summaryProps.totals).gross
}

/** The first reason the invoice cannot be created or issued; it stands under the main action. */
function issueBlockOf(draftBlockReason: DraftBlockReason | null | undefined, summaryProps: FooterSummaryProps) {
  return draftBlockReason?.step === 'issue' || draftBlockReason?.kind === 'noLines'
    ? draftBlockReason.kind
    : summaryProps.issueBlocked
}

/** The expanded checkout: the summary with, below its title, the customer block and why a draft is blocked. */
function CheckoutPanel({
  onClose,
  customerBlockLevel,
  customerBlockReason,
  onIssueOverrideChange,
  overrideKey,
  draftBlockReason,
  summaryProps,
}: Pick<
  CheckoutFooterProps,
  | 'onClose'
  | 'customerBlockLevel'
  | 'customerBlockReason'
  | 'onIssueOverrideChange'
  | 'overrideKey'
  | 'draftBlockReason'
> & { summaryProps: FooterSummaryProps }) {
  return (
    // Focus events bubble: leaving a discount field (the summary's only inputs) stores the discounts.
    <div className="border-t px-4 pb-6 pt-4 md:px-6" onBlur={(event) => event.target.matches('[data-checkout-discount]') && summaryProps.onCommitDiscounts?.()}>
      <CheckoutSummary
        {...summaryProps}
        onClose={onClose}
        notices={
          <>
            {onIssueOverrideChange ? (
              <InvoiceIssueBlockControl
                key={overrideKey ?? customerBlockLevel ?? 'block'}
                blockLevel={customerBlockLevel}
                blockReason={customerBlockReason}
                onChange={onIssueOverrideChange}
              />
            ) : null}
            <PayerReferenceIssueControl key={overrideKey} {...summaryProps.payer} />
            <CheckoutDraftBlockReason
              reason={draftBlockReason}
              onOpenTask={summaryProps.onReopenTask}
              actionBinding={summaryProps.actionBinding}
            />
          </>
        }
      />
    </div>
  )
}

/** What the amounts need to be read right: failed reads and what goes beyond the approval. */
function FooterHints({
  summaryProps,
  fixedTotals,
  onRetryVatRates,
  shopSuppliesError,
  onRetryShopSupplies,
  hideOverrun,
}: Pick<CheckoutFooterProps, 'fixedTotals' | 'onRetryVatRates' | 'shopSuppliesError' | 'onRetryShopSupplies'> & {
  summaryProps: FooterSummaryProps
  hideOverrun: boolean
}) {
  const record = summaryProps.actionBinding.record
  return (
    <>
      <CheckoutVatRatesError fixedTotals={fixedTotals} liveTax={summaryProps.totals.tax} onRetry={onRetryVatRates} />
      <CheckoutShopSuppliesError failed={shopSuppliesError} onRetry={onRetryShopSupplies} />
      {hideOverrun ? null : <CheckoutOverrunHint orderId={record.id} orderStatus={record.status} />}
      <CheckoutApprovalLimitHint check={record.approvalLimit} orderStatus={record.status} />
    </>
  )
}

/** The one main action: in the open billing the step of its invoice, else the given one, else the checkout. */
function FooterMainAction({
  isCheckoutOpen,
  primaryAction,
  primaryActionLabel,
  onPrimaryAction,
  draftBlockReason,
  summaryProps,
}: Pick<CheckoutFooterProps, 'isCheckoutOpen' | 'primaryActionLabel' | 'onPrimaryAction' | 'draftBlockReason'> & {
  primaryAction?: ReactNode
  summaryProps: FooterSummaryProps
}) {
  if (isCheckoutOpen && hasOpenInvoiceStep(summaryProps)) {
    return <CheckoutInvoiceMainAction {...summaryProps} issueBlocked={issueBlockOf(draftBlockReason, summaryProps)} />
  }
  if (!isCheckoutOpen && primaryAction !== undefined) return primaryAction
  const { actionBinding } = summaryProps
  return (
    <WorkOrderDetailActionButton
      binding={actionBinding}
      actionId={
        isWorkOrderInvoiceOpenable(actionBinding.record) ? ENTITY_ACTION_IDS.workOrderOpenInvoice : ENTITY_ACTION_IDS.workOrderCheckout
      }
      page={{ toggleCheckout: onPrimaryAction }}
      variant="default"
      size="lg"
      showIcon={false}
      label={primaryActionLabel}
      className="max-md:min-h-11 max-md:px-4"
    />
  )
}

/**
 * Sticky footer of the work order (`DocumentTotalsBar`): net, VAT per rate, gross, the over-approval hint and the ONE
 * primary action of the page: the given one, else the checkout; while that is open, creating or issuing the invoice. Ctrl+Enter
 * presses it.
 */
export function CheckoutFooter({
  isCheckoutOpen,
  primaryActionLabel,
  onPrimaryAction,
  onClose,
  customerBlockLevel,
  customerBlockReason,
  onIssueOverrideChange,
  overrideKey,
  draftBlockReason,
  fixedTotals,
  onRetryVatRates,
  shopSuppliesError,
  onRetryShopSupplies,
  primaryAction,
  reason,
  overApprovalInReason = false,
  netStands,
  outstanding = 'none',
  ...summaryProps
}: CheckoutFooterProps & CheckoutActionBindingProps & {
  /** The main action of the order; undefined: the checkout. Null: nothing to do here, or not known yet. */
  primaryAction?: ReactNode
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
  const record = summaryProps.actionBinding.record
  const totals = footerTotalLines(t, summaryProps, fixedTotals)
  const { due, state } = useAmountDue({ source: { workshopOrderId: record.id }, gross: customerGross(summaryProps, fixedTotals), outstanding })
  const mainRef = useMainActionShortcut()

  return (
    <DocumentTotalsBar
      id="order-checkout"
      label={t('checkout.totals.label')}
      expanded={isCheckoutOpen}
      compactOnPhone
      steadyReason
      netStands={netStands}
      className="mt-auto"
      net={totals.net}
      vat={totals.vat}
      gross={state ? { ...totals.gross, badge: <StatusBadge status={state} /> } : totals.gross}
      due={due}
      hint={
        <FooterHints
          summaryProps={summaryProps}
          fixedTotals={fixedTotals}
          onRetryVatRates={onRetryVatRates}
          shopSuppliesError={shopSuppliesError}
          onRetryShopSupplies={onRetryShopSupplies}
          hideOverrun={overApprovalInReason && !isCheckoutOpen}
        />
      }
      primaryAction={
        <div ref={mainRef} className="flex min-h-10 items-center md:justify-end" data-testid="workshop-order-main-action">
          <FooterMainAction
            isCheckoutOpen={isCheckoutOpen}
            primaryAction={primaryAction}
            primaryActionLabel={primaryActionLabel}
            onPrimaryAction={onPrimaryAction}
            draftBlockReason={draftBlockReason}
            summaryProps={summaryProps}
          />
        </div>
      }
      disabledReason={{ id: 'workshop-order-main-reason', text: isCheckoutOpen ? null : reason }}
    >
      {isCheckoutOpen ? (
        <CheckoutPanel
          onClose={onClose}
          customerBlockLevel={customerBlockLevel}
          customerBlockReason={customerBlockReason}
          onIssueOverrideChange={onIssueOverrideChange}
          overrideKey={overrideKey}
          draftBlockReason={draftBlockReason}
          summaryProps={summaryProps}
        />
      ) : null}
    </DocumentTotalsBar>
  );
}
