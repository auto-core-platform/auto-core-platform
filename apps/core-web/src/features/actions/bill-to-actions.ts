import { Pencil } from "lucide-react";
import type { TFunction } from "i18next";

import {
  canOpenCustomer,
  canOpenWorkshopOrder,
} from "./action-role-predicates";
import {
  ENTITY_ACTION_IDS as ids,
  type EntityActionDefinition,
} from "./entity-action";

export type BillToEditContext = { startEditing: () => void };
type BillToEditAction = EntityActionDefinition<undefined, BillToEditContext>;

/** Opens the bill-to picker on the customer detail ("Rechnungsempfänger (abweichend)"). */
export function createCustomerBillToAction(
  t: TFunction<"customers">,
): BillToEditAction {
  return {
    id: ids.customerEditBillTo,
    kind: "run",
    label: t("billTo.change"),
    icon: Pencil,
    isAllowedForRole: canOpenCustomer,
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
    isAllowedForRole: canOpenWorkshopOrder,
    isEnabled: () => true,
    run: (_record, { startEditing }) => {
      startEditing();
    },
  };
}
