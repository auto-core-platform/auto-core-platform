import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { getErrorMessage } from "@/lib/error-utils";
import type { CostBearer, WorkshopTask } from "@/api/types";
import { useWarrantyPayerOptions } from "@/api/warranty-payer-options";
import { hasThirdPartyWork } from "@/features/actions/third-party-work";
import { useUpdateWorkshopTask } from "@/api/workshop";
import { useFinanceSettings } from "@/api/useFinance";
import { createTaskCostBearerAction } from "@/features/actions/task-cost-bearer-actions";
import { createTaskMandatoryAction } from "@/features/actions/task-mandatory-actions";
import { createTaskPayerAction } from "@/features/actions/task-payer-actions";
import { useActionAccess } from "@/features/actions/use-action-access";
import { usePublishCurrentRecordActions } from "@/features/actions/use-current-record-actions";
import { payerChangeNames } from "@/components/workshop/TaskPayerControl";
import { usePayerChange } from "@/components/workshop/usePayerChange";

type Props = {
  workshopOrderId: string;
  orderLabel: string;
  tasks: WorkshopTask[];
  readOnly: boolean;
};

/** Publishes "required task", "change cost bearer" and "change payer" to Cmd+K; renders only their price question. */
export function TaskCostBearerPaletteActions({
  workshopOrderId,
  orderLabel,
  tasks,
  readOnly,
}: Props) {
  const { t } = useTranslation(["workshop", "enums"]);
  const { data: settings } = useFinanceSettings();
  const payerChange = usePayerChange(workshopOrderId);
  const access = useActionAccess();
  const enabled = settings?.split_invoicing_enabled === true;
  const updateTask = useUpdateWorkshopTask();

  const { change } = payerChange;
  const updateCostBearer = useCallback(
    async (taskId: string, costBearer: CostBearer) => {
      const task = tasks.find((entry) => entry.id === taskId);
      if (!task) return;
      await change({
        task,
        target: { costBearer },
        failure: t("workshop:orderDetail.toast.costBearerUpdateFailed"),
      });
    },
    [change, t, tasks],
  );
  const updateMandatory = useCallback(
    async (taskId: string, isMandatory: boolean) => {
      try {
        await updateTask.mutateAsync({
          orderId: workshopOrderId,
          taskId,
          isMandatory,
        });
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t("workshop:taskList.mandatorySaveFailed")));
      }
    },
    [t, updateTask, workshopOrderId],
  );
  const hasPaidTask = tasks.some(hasThirdPartyWork);
  const { data: payerOptions } = useWarrantyPayerOptions(
    workshopOrderId,
    enabled && hasPaidTask,
  );
  const updatePayer = useCallback(
    async (taskId: string, payerCustomerId: string | null) => {
      const task = tasks.find((entry) => entry.id === taskId);
      if (!task) return;
      await change({
        task,
        target: { payerCustomerId },
        payerNames:
          payerOptions &&
          payerChangeNames(payerOptions, taskId, { id: payerCustomerId }, {
            none: t("workshop:taskPayer.none"),
            proposal: t("workshop:taskPayer.reset"),
          }),
        failure: t("workshop:taskPayer.saveFailed"),
      });
    },
    [change, payerOptions, t, tasks],
  );
  const record = useMemo(() => ({ id: workshopOrderId }), [workshopOrderId]);
  const runContext = useMemo(
    () => ({ updateCostBearer, updateMandatory, updatePayer }),
    [updateCostBearer, updateMandatory, updatePayer],
  );
  const definitions = useMemo(
    () => [
      createTaskMandatoryAction(tasks, readOnly, {
        action: t("workshop:taskList.mandatoryAction"),
        require: (title) => t("workshop:taskList.mandatoryRequire", { title }),
        release: (title) => t("workshop:taskList.mandatoryRelease", { title }),
      }),
      ...(enabled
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
            createTaskPayerAction(tasks, readOnly, payerOptions, {
              action: t("workshop:taskPayer.change"),
              reset: t("workshop:taskPayer.reset"),
            }),
          ]
        : []),
    ],
    [enabled, payerOptions, readOnly, t, tasks],
  );
  usePublishCurrentRecordActions(
    "workshop_order",
    record,
    definitions,
    runContext,
    access,
    orderLabel,
  );
  return payerChange.dialog;
}
