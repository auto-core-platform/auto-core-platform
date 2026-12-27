import { Pencil } from "lucide-react";
import type { TFunction } from "i18next";

import {
  canEditBillTo,
  canUpdateSalesOrder,
} from "./action-role-predicates";
import {
  ENTITY_ACTION_IDS as ids,
  type EntityActionDefinition,
} from "./entity-action";

export type BillToEditContext = { startEditing: () => void };
type BillToEditAction = EntityActionDefinition<{ id: string }, BillToEditContext>;

/** Opens the bill-to picker on the customer detail ("Rechnungsempfänger (abweichend)"). */
export function createCustomerBillToAction(
  t: TFunction<"customers">,
): BillToEditAction {
  return {
    id: ids.customerEditBillTo,
    kind: "run",
    label: t("billTo.change"),
    icon: Pencil,
    isAllowed: canEditBillTo,
    isEnabled: () => true,
    run: (_record, { startEditing }) => {
      startEditing();
    },
  };
}

/** Opens the bill-to picker on a workshop order that is not invoiced yet. */
export function createOrderBillToAction(
  t: TFunction<"workshop">,
): BillToEditAction {
  return {
    id: ids.workOrderEditBillTo,
    kind: "run",
    label: t("orderParties.change"),
    icon: Pencil,
    isAllowed: canEditBillTo,
    isEnabled: () => true,
    run: (_record, { startEditing }) => {
      startEditing();
    },
  };
}

/** Opens the invoice recipient picker on a sales order without an invoice (AUT-3337). */
export function createSalesOrderBillToAction(
  t: TFunction<"sales">,
): BillToEditAction {
  return {
    id: ids.salesOrderEditBillTo,
    kind: "run",
    label: t("orders.detail.billTo.change"),
    icon: Pencil,
    isAllowed: canUpdateSalesOrder,
    isEnabled: () => true,
    run: (_record, { startEditing }) => {
      startEditing();
    },
  };
}
