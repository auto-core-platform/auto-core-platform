import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import { cn, formatCurrency } from '@/lib/utils'
import { useStickyBottomChromeHeight } from '@/components/layout/use-sticky-bottom-chrome-height'
import type { CheckoutFooterTotalKind } from '@/lib/workshop-checkout-billing'
import {
  CheckoutSummary,
  type CheckoutActionBindingProps,
  type CheckoutSummaryProps,
} from "./CheckoutSummary";
import { CheckoutDraftBlockReason } from "./CheckoutDraftBlockReason";
import type { DraftBlockReason } from "../hooks/useWorkshopCheckout.logic";
import { CheckoutOverrunHint } from "./CheckoutOverrunHint";
import { WorkOrderDetailActionButton } from "./WorkOrderDetailActionButton";
import { InvoiceIssueBlockControl } from "./InvoiceIssueBlockControl";
import type { CustomerBlockOverridePayload } from "@/components/customers/CustomerBlockOverrideControl";

export interface CheckoutFooterProps extends CheckoutSummaryProps {
  checkoutFooterTotal: number;
  checkoutFooterTotalKind?: CheckoutFooterTotalKind;
  isCheckoutOpen: boolean;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  onClose: () => void;
  customerBlockLevel?: string | null;
  customerBlockReason?: string | null;
  onIssueOverrideChange?: (payload: CustomerBlockOverridePayload | undefined) => void;
  issueBlocked?: boolean;
  overrideKey?: string;
  draftBlockReason?: DraftBlockReason | null;
}

export function CheckoutFooter({
  checkoutFooterTotal,
  checkoutFooterTotalKind = 'net',
  isCheckoutOpen,
  primaryActionLabel,
  onPrimaryAction,
  onClose,
  customerBlockLevel,
  customerBlockReason,
  onIssueOverrideChange,
  overrideKey,
  draftBlockReason,
  ...summaryProps
}: CheckoutFooterProps & CheckoutActionBindingProps) {
  const { t } = useTranslation('workshop')
  const stickyChromeRef = useStickyBottomChromeHeight<HTMLDivElement>()

  return (
    <section
      id="order-checkout"
      data-sticky-bottom-chrome=""
      className={cn(
        "sticky bottom-[var(--phone-nav-h)] z-20 -mx-4 bg-background/95 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur md:-mx-6",
        isCheckoutOpen &&
          "max-md:max-h-[calc(100dvh-var(--phone-nav-h))] max-md:overflow-y-auto",
      )}
    >
      <div
        ref={stickyChromeRef}
        data-sticky-bottom-chrome-measure=""
        className="border-t px-4 pt-3 pb-4 md:px-6 md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="whitespace-nowrap text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t(
                checkoutFooterTotalKind === 'gross'
                  ? 'checkout.grossTotal'
                  : 'checkout.netTotal',
              )}
            </div>
            <div className="whitespace-nowrap text-xl font-semibold tracking-tight tabular-nums">
              {formatCurrency(checkoutFooterTotal)}
            </div>
            <CheckoutOverrunHint
              orderId={summaryProps.actionBinding.record.id}
              orderStatus={summaryProps.actionBinding.record.status}
            />
          </div>
          <WorkOrderDetailActionButton
            binding={summaryProps.actionBinding}
            actionId={
              isWorkOrderInvoiceOpenable(summaryProps.actionBinding.record)
                ? ENTITY_ACTION_IDS.workOrderOpenInvoice
                : ENTITY_ACTION_IDS.workOrderCheckout
            }
            page={{ toggleCheckout: onPrimaryAction }}
            variant="default"
            showIcon={false}
            label={primaryActionLabel}
            className="max-md:min-h-11"
          />
        </div>
      </div>

      {isCheckoutOpen && (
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
          <CheckoutDraftBlockReason
            reason={draftBlockReason}
            onOpenTask={summaryProps.onReopenTask}
            actionBinding={summaryProps.actionBinding}
          />
          <CheckoutSummary {...summaryProps} />
        </div>
      )}
    </section>
  );
}
