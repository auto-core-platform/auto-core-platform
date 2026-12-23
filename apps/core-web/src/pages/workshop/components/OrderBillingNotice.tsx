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
}: {
  invoice: OrderInvoice;
  linked: boolean;
}) {
  const { t } = useTranslation("workshop");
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

/** The notice matters once an invoice exists that is credited, billed in an earlier round, or closes the order. */
function isNoticeNeeded(order: WorkshopOrder, issued: OrderInvoice[]): boolean {
  if (issued.length === 0) return false;
  if (order.status === "INVOICED") return true;
  return (
    Boolean(order.billedLineItemIds?.length) ||
    issued.some((invoice) => (invoice.creditNotes?.length ?? 0) > 0)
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
  const issued = (order.invoices ?? []).filter(
    (invoice) => invoice.status !== "DRAFT",
  );
  if (!isNoticeNeeded(order, issued)) return null;

  return (
    <section
      aria-label={t("billingNotice.label")}
      data-testid="order-billing-notice"
      className="space-y-2 rounded-lg border bg-card p-4 text-sm"
    >
      <ul>
        {issued.map((invoice) => (
          <InvoiceRow key={invoice.id} invoice={invoice} linked={linked} />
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
