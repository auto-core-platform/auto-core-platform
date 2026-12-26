import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import { formatCurrency } from '@/lib/utils'
import { DocumentTotalsBar, type DocumentTotalLine } from '@/components/document/DocumentTotalsBar'
import {
  CheckoutSummary,
  type CheckoutActionBindingProps,
  type CheckoutSummaryProps,
} from "./CheckoutSummary";
import { CheckoutDraftBlockReason } from "./CheckoutDraftBlockReason";
import type { DraftBlockReason } from "../hooks/useWorkshopCheckout.logic";
import { CheckoutOverrunHint } from "./CheckoutOverrunHint";
import { CheckoutApprovalLimitHint } from "./CheckoutApprovalLimitHint";
import { CheckoutShopSuppliesError } from "./CheckoutShopSupplies";
import { WorkOrderDetailActionButton } from "./WorkOrderDetailActionButton";
import { OrderPrimaryAction } from "./OrderMainAction";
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
  payerMissing?: PayerReferenceMissing;
  onPayerReasonChange?: (reason: string) => void;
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

type FooterSummaryProps = CheckoutSummaryProps &
  CheckoutActionBindingProps &
  Pick<CheckoutFooterProps, 'onCommitDiscounts'>

/** The rounding line below VAT, only when net + VAT do not add up to gross. */
function roundingLines(t: TFunction<'workshop'>, net: number, tax: number, gross: number): DocumentTotalLine[] {
  const rounding = checkoutRounding(net, tax, gross)
  if (rounding === null) return []
  return [{ id: 'rounding', label: t('checkout.totals.rounding'), text: formatCurrency(rounding), testId: 'checkout-rounding' }]
}

type TotalLines = { net: DocumentTotalLine; vat: DocumentTotalLine[]; gross: DocumentTotalLine }

function singleVatLine(t: TFunction<'workshop'>, text: string): DocumentTotalLine[] {
  return [{ id: 'vat', label: t('checkout.totals.vat'), text, testId: 'checkout-vat' }]
}

function vatLines(t: TFunction<'workshop'>, buckets: CheckoutFixedTotals['vat'], taxTotal: number): DocumentTotalLine[] {
  if (!buckets) return singleVatLine(t, formatCheckoutAmount(taxTotal))
  return buckets.map((bucket) => ({
    id: String(bucket.rate),
    label: t('checkout.totals.vatRate', { rate: bucket.rate }),
    text: formatCurrency(bucket.tax),
    testId: `checkout-vat-${bucket.rate}`,
  }))
}

function totalLines(t: TFunction<'workshop'>, grossLabel: string, net: string, vat: DocumentTotalLine[], gross: string): TotalLines {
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
  t: TFunction<'workshop'>,
  summaryProps: FooterSummaryProps,
  fixedTotals: CheckoutFixedTotals | null | undefined,
): TotalLines {
  const view = summaryProps.costBearers
  const grossLabel = view ? t('costBearers.customerPays') : t('checkout.totals.gross')
  // With several payers only the customer's amount is shown, never the order total (AUT-4047).
  if (view && view.status !== 'ready') {
    const text = view.status === 'loading' ? '…' : '–'
    return totalLines(t, grossLabel, text, singleVatLine(t, text), text)
  }
  const totals = view?.customer ?? fixedTotals ?? liveTotals(summaryProps)
  const vat = [...vatLines(t, totals.vat, totals.tax), ...roundingLines(t, totals.net, totals.tax, totals.gross)]
  return totalLines(t, grossLabel, formatCurrency(totals.net), vat, formatCheckoutAmount(totals.gross))
}

/** The expanded checkout: title with close, the customer block control, why a draft is blocked, and the summary. */
function CheckoutPanel({
  onClose,
  customerBlockLevel,
  customerBlockReason,
  onIssueOverrideChange,
  payerMissing,
  onPayerReasonChange,
  overrideKey,
  draftBlockReason,
  summaryProps,
}: Pick<
  CheckoutFooterProps,
  | 'onClose'
  | 'customerBlockLevel'
  | 'customerBlockReason'
  | 'onIssueOverrideChange'
  | 'payerMissing'
  | 'onPayerReasonChange'
  | 'overrideKey'
  | 'draftBlockReason'
> & { summaryProps: FooterSummaryProps }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="border-t px-4 pb-4 pt-4 md:px-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">
          {t("checkout.title")}
        </h2>
        <WorkOrderDetailActionButton
          binding={summaryProps.actionBinding}
          actionId={ENTITY_ACTION_IDS.workOrderCheckout}
          page={{ toggleCheckout: onClose }}
          variant="outline"
          size="sm"
          icon={X}
          iconClassName="mr-1.5"
          label={t("checkout.close")}
          className="max-md:min-h-11"
        />
      </div>
      {onIssueOverrideChange ? (
        <InvoiceIssueBlockControl
          key={overrideKey ?? customerBlockLevel ?? 'block'}
          blockLevel={customerBlockLevel}
          blockReason={customerBlockReason}
          onChange={onIssueOverrideChange}
        />
      ) : null}
      {payerMissing && onPayerReasonChange ? (
        <PayerReferenceIssueControl key={overrideKey} missing={payerMissing} onReasonChange={onPayerReasonChange} />
      ) : null}
      <CheckoutDraftBlockReason
        reason={draftBlockReason}
        onOpenTask={summaryProps.onReopenTask}
        actionBinding={summaryProps.actionBinding}
      />
      {/* Focus events bubble: leaving a discount field (the summary's only inputs) stores the discounts. */}
      <div onBlur={(event) => event.target.matches('input') && summaryProps.onCommitDiscounts?.()}>
        <CheckoutSummary
          {...summaryProps}
          issueBlocked={
            draftBlockReason?.step === 'issue' || draftBlockReason?.kind === 'noLines'
              ? draftBlockReason.kind
              : summaryProps.issueBlocked
          }
        />
      </div>
    </div>
  )
}

/**
 * Sticky footer of the work order (`DocumentTotalsBar`): net, VAT per rate, gross, the over-approval hint and the ONE
 * primary action of the page: "Fahrzeugannahme" while the check-in is open, afterwards the checkout ("Abrechnung").
 */
export function CheckoutFooter({
  isCheckoutOpen,
  primaryActionLabel,
  onPrimaryAction,
  onClose,
  customerBlockLevel,
  customerBlockReason,
  onIssueOverrideChange,
  payerMissing,
  onPayerReasonChange,
  overrideKey,
  draftBlockReason,
  fixedTotals,
  onRetryVatRates,
  shopSuppliesError,
  onRetryShopSupplies,
  checkInHref,
  acceptAction,
  ...summaryProps
}: CheckoutFooterProps & CheckoutActionBindingProps & { checkInHref?: string | null; acceptAction?: ReactNode }) {
  const { t } = useTranslation('workshop')
  const record = summaryProps.actionBinding.record
  const totals = footerTotalLines(t, summaryProps, fixedTotals)

  return (
    <DocumentTotalsBar
      id="order-checkout"
      label={t('checkout.totals.label')}
      expanded={isCheckoutOpen}
      compactOnPhone
      net={totals.net}
      vat={totals.vat}
      gross={totals.gross}
      hint={
        <>
          <CheckoutVatRatesError fixedTotals={fixedTotals} liveTax={summaryProps.totals.tax} onRetry={onRetryVatRates} />
          <CheckoutShopSuppliesError failed={shopSuppliesError} onRetry={onRetryShopSupplies} />
          <CheckoutOverrunHint orderId={record.id} orderStatus={record.status} />
          <CheckoutApprovalLimitHint check={record.approvalLimit} orderStatus={record.status} />
        </>
      }
      primaryAction={
        acceptAction ?? <OrderPrimaryAction
          orderId={record.id}
          checkInHref={checkInHref}
          checkoutAction={
            <WorkOrderDetailActionButton
              binding={summaryProps.actionBinding}
              actionId={
                isWorkOrderInvoiceOpenable(record)
                  ? ENTITY_ACTION_IDS.workOrderOpenInvoice
                  : ENTITY_ACTION_IDS.workOrderCheckout
              }
              page={{ toggleCheckout: onPrimaryAction }}
              variant="default"
              showIcon={false}
              label={primaryActionLabel}
              className="max-md:min-h-11"
            />
          }
        />
      }
    >
      {isCheckoutOpen ? (
        <CheckoutPanel
          onClose={onClose}
          customerBlockLevel={customerBlockLevel}
          customerBlockReason={customerBlockReason}
          onIssueOverrideChange={onIssueOverrideChange}
          payerMissing={payerMissing}
          onPayerReasonChange={onPayerReasonChange}
          overrideKey={overrideKey}
          draftBlockReason={draftBlockReason}
          summaryProps={summaryProps}
        />
      ) : null}
    </DocumentTotalsBar>
  );
}
