import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import type { WorkshopOrder } from "@/api/types";
import { useAccess } from "@/access/use-access";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { canOpenBackOfficeDetail } from "@/features/actions/action-role-predicates";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { canBillWorkOrderExtras } from "@/features/actions/work-order-detail-actions";
import type { useSupplementaryBilling } from "../hooks/useSupplementaryBilling";
import {
  WorkOrderDetailActionButton,
  type WorkOrderDetailActionBinding,
} from "./WorkOrderDetailActionButton";
import { billingNoticeInvoices } from "./billing-notice-invoices";

type OrderInvoice = NonNullable<WorkshopOrder["invoices"]>[number];

/** A document number that links to its page for members who may open invoices. */
function DocumentRef({
  to,
  children,
  linked,
}: {
  to: string;
  children: string;
  linked: boolean;
}) {
  if (!linked) return <span>{children}</span>;
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center underline underline-offset-4"
    >
      {children}
    </Link>
  );
}

function InvoiceRow({
  invoice,
  linked,
  showBearer,
}: {
  invoice: OrderInvoice;
  linked: boolean;
  showBearer: boolean;
}) {
  const { t } = useTranslation(["workshop", "enums"]);
  const number = invoice.invoice_number ?? "—";
  return (
    <li className="flex flex-wrap items-center gap-x-3">
      <DocumentRef to={`/sales/invoices/${invoice.id}`} linked={linked}>
        {t(
          invoice.fully_credited_at
            ? "billingNotice.credited"
            : "billingNotice.invoice",
          { number },
        )}
      </DocumentRef>
      {showBearer && (
        <span className="text-muted-foreground">
          {t(`enums:costBearer.${invoice.cost_bearer ?? "CUSTOMER"}`)}
        </span>
      )}
      {(invoice.creditNotes ?? []).map((creditNote) => (
        <DocumentRef
          key={creditNote.id}
          to={`/finance/credit-notes/${creditNote.id}`}
          linked={linked}
        >
          {creditNote.credit_number
            ? t("billingNotice.creditNote", {
                number: creditNote.credit_number,
              })
            : t("billingNotice.creditNotePending")}
        </DocumentRef>
      ))}
    </li>
  );
}

/** AUT-4049: invoices and credit notes of the order, and the way to an additional invoice. */
export function OrderBillingNotice({
  order,
  actionBinding,
  supplementary,
}: {
  order: WorkshopOrder;
  actionBinding: WorkOrderDetailActionBinding;
  supplementary: ReturnType<typeof useSupplementaryBilling>;
}) {
  const { t } = useTranslation("workshop");
  const linked = canOpenBackOfficeDetail(useAccess());
  const issued = billingNoticeInvoices(order);
  if (issued.length === 0) return null;
  const showBearer = (order.invoices ?? []).some(
    (invoice) => (invoice.cost_bearer ?? "CUSTOMER") !== "CUSTOMER",
  );

  return (
    <section
      aria-label={t("billingNotice.label")}
      data-testid="order-billing-notice"
      className="space-y-2 rounded-lg border bg-card p-4 text-sm"
    >
      <ul>
        {issued.map((invoice) => (
          <InvoiceRow
            key={invoice.id}
            invoice={invoice}
            linked={linked}
            showBearer={showBearer}
          />
        ))}
      </ul>
      {order.billedLineItemIds?.length && order.status !== "INVOICED" ? (
        <p>{t("billingNotice.onlyNew")}</p>
      ) : null}
      {canBillWorkOrderExtras(order) ? (
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={ENTITY_ACTION_IDS.workOrderSupplementaryBilling}
          page={{ requestSupplementaryBilling: supplementary.request }}
          variant="outline"
          className="min-h-11"
        />
      ) : null}
      <AlertDialog
        open={supplementary.isOpen}
        onOpenChange={supplementary.setOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("billingNotice.supplementaryTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("billingNotice.supplementaryDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">
              {t("billingNotice.supplementaryCancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              disabled={supplementary.isPending}
              onClick={(event) => {
                event.preventDefault();
                void supplementary.confirm();
              }}
            >
              {t("billingNotice.supplementaryConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
