import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useActionAccess } from "@/features/actions/use-action-access";
import { workshopKeys } from "@/api/workshop";
import type { WorkshopOrder } from "@/api/types";
import { Alert } from "@/components/ui/alert";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import {
  createLoanerBookingActions,
  loanerBookingActionId,
  toLoanerBookingActionBooking,
} from "@/features/actions/loaner-actions";
import {
  onLoanerReturnRequest,
  requestLoanerReturn,
} from "@/features/actions/loaner-return-request";
import { RegistryActionByIdButton } from "@/features/actions/RegistryActionButton";
import { useWorkOrderActionRunContext } from "@/features/actions/use-work-order-action-run-context";
import { workshopOrderToListRow } from "@/features/peek/WorkshopOrderPeekContent";
import { formatDateShort } from "@/lib/format";
import { LoanerReturnDialog } from "../LoanerReturnDialog";

type LoanerStatus = "RESERVED" | "HANDED_OVER";

/** Closing phases of an order in which a loaner not back yet is worth a warning. */
export function hasOpenLoanerAtClosing(
  order: Pick<WorkshopOrder, "status" | "loanerBooking">,
): boolean {
  const loaner = order.loanerBooking;
  if (!loaner) return false;
  const loanerOpen =
    loaner.status === "RESERVED" || loaner.status === "HANDED_OVER";
  return (
    loanerOpen && (order.status === "COMPLETED" || order.status === "INVOICED")
  );
}

/** Text keys and registry action ids offered per open loaner status. */
const OPEN_LOANER_NOTICE = {
  HANDED_OVER: {
    title: "orderHeader.loanerOpenTitle",
    body: "orderHeader.loanerOpenBody",
    actions: [
      {
        id: ENTITY_ACTION_IDS.loanerBookingReturn,
        labelKey: "orderHeader.loanerOpenReturn",
      },
    ],
  },
  RESERVED: {
    title: "orderHeader.loanerReservedTitle",
    body: "orderHeader.loanerReservedBody",
    actions: [
      {
        id: ENTITY_ACTION_IDS.loanerBookingNoShow,
        labelKey: "orderHeader.loanerOpenNoShow",
      },
      {
        id: ENTITY_ACTION_IDS.loanerBookingCancel,
        labelKey: "orderHeader.loanerOpenCancel",
      },
    ],
  },
} as const;

/** Warning for a finished or invoiced order whose loaner is not back yet, with the registry actions in place. */
export function OrderOpenLoanerNotice({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation("workshop");
  const access = useActionAccess();
  const queryClient = useQueryClient();
  const runContext = useWorkOrderActionRunContext();
  const [returnOpen, setReturnOpen] = useState(false);
  const loaner = order.loanerBooking;
  const loanerId = loaner?.id;
  const refreshOrder = () =>
    queryClient.invalidateQueries({ queryKey: workshopKeys.detail(order.id) });

  function closeDialog() {
    setReturnOpen(false);
    void refreshOrder();
  }

  // Cancel and no-show change the loaner of this order, so the order is read again (the notice must go).
  const withRefresh =
    (run?: (bookingId: string) => void | Promise<void>) =>
    async (bookingId: string) => {
      await run?.(bookingId);
      await refreshOrder();
    };
  const noticeContext = {
    ...runContext,
    cancelLoanerBooking: withRefresh(runContext.cancelLoanerBooking),
    markLoanerNoShow: withRefresh(runContext.markLoanerNoShow),
    page: { return: requestLoanerReturn },
  };

  // The dialog belongs to the order in every status, so Cmd+K return works while the car is still in the workshop.
  useEffect(
    () =>
      onLoanerReturnRequest((bookingId) => {
        const handled =
          loanerId === bookingId &&
          order.loanerBooking?.status === "HANDED_OVER";
        if (handled) setReturnOpen(true);
        return handled;
      }),
    [loanerId, order.loanerBooking?.status],
  );

  const returnDialog = (
    <LoanerReturnDialog
      booking={returnOpen && loanerId ? { id: loanerId } : null}
      onClose={closeDialog}
    />
  );
  if (!loaner || !hasOpenLoanerAtClosing(order)) return returnDialog;
  const copy = OPEN_LOANER_NOTICE[loaner.status as LoanerStatus];
  const definitions = createLoanerBookingActions(t);
  const record = {
    id: loaner.loanerVehicleId,
    bookings: [
      toLoanerBookingActionBooking(
        loaner,
        workshopOrderToListRow(order).customer,
      ),
    ],
  };
  const label = loaner.vehiclePlate ?? loaner.displayName;

  return (
    <>
      <Alert
        data-testid="order-open-loaner-notice"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex min-w-0 items-start gap-2">
          <TriangleAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-foreground"
            aria-hidden
          />
          <div className="min-w-0">
            <p className="font-medium">{t(copy.title)}</p>
            <p className="text-muted-foreground">
              {t(copy.body, { label, date: formatDateShort(loaner.plannedTo) })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {copy.actions.map((action) => (
            <RegistryActionByIdButton
              key={action.id}
              definitions={definitions}
              actionId={loanerBookingActionId(action.id, loaner.id)}
              record={record}
              runContext={noticeContext}
              access={access}
              label={t(action.labelKey)}
              showIcon={false}
              className="min-h-11"
            />
          ))}
        </div>
      </Alert>
      {returnDialog}
    </>
  );
}
