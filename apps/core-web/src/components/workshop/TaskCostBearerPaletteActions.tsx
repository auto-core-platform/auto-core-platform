import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { CostBearer, WorkshopTask } from "@/api/types";
import { useUpdateWorkshopTask } from "@/api/workshop";
import { useFinanceSettings } from "@/api/useFinance";
import { createTaskCostBearerAction } from "@/features/actions/task-cost-bearer-actions";
import { useActionAccess } from "@/features/actions/use-action-access";
import { usePublishCurrentRecordActions } from "@/features/actions/use-current-record-actions";
import { getErrorMessage } from "@/lib/error-utils";

type Props = {
  workshopOrderId: string;
  orderLabel: string;
  tasks: WorkshopTask[];
  readOnly: boolean;
};

/** Publishes "change cost bearer" to Cmd+K for the order on screen; renders nothing. */
export function TaskCostBearerPaletteActions({
  workshopOrderId,
  orderLabel,
  tasks,
  readOnly,
}: Props) {
  const { t } = useTranslation(["workshop", "enums"]);
  const { data: settings } = useFinanceSettings();
  const updateTask = useUpdateWorkshopTask();
  const access = useActionAccess();
  const enabled = settings?.split_invoicing_enabled === true;

  const updateCostBearer = useCallback(
    async (taskId: string, costBearer: CostBearer) => {
      try {
        await updateTask.mutateAsync({
          orderId: workshopOrderId,
          taskId,
          costBearer,
        });
      } catch (error: unknown) {
        toast.error(
          getErrorMessage(
            error,
            t("workshop:orderDetail.toast.costBearerUpdateFailed"),
          ),
        );
      }
    },
    [t, updateTask, workshopOrderId],
  );
  const record = useMemo(() => ({ id: workshopOrderId }), [workshopOrderId]);
  const runContext = useMemo(() => ({ updateCostBearer }), [updateCostBearer]);
  const definitions = useMemo(
    () =>
      enabled
        ? [
            createTaskCostBearerAction(tasks, readOnly, {
              action: t("workshop:taskList.costBearer"),
              bearers: {
                CUSTOMER: t("enums:costBearer.CUSTOMER"),
                WARRANTY: t("enums:costBearer.WARRANTY"),
                GOODWILL: t("enums:costBearer.GOODWILL"),
                INTERNAL: t("enums:costBearer.INTERNAL"),
              },
            }),
          ]
        : [],
    [enabled, readOnly, t, tasks],
  );
  usePublishCurrentRecordActions(
    "workshop_order",
    record,
    definitions,
    runContext,
    access,
    orderLabel,
  );
  return null;
}
