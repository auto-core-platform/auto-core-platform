import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAccess } from "@/access/use-access";
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
} from "@/api/workshop-part-lines";
import type { WorkshopOrder } from "@/api/types";
import { mapRegistryActionsToPalette } from "@/components/global-search/global-search-context-actions";
import { canManageWorkshopTasks } from "@/features/actions/action-role-predicates";
import { publishSelectionPaletteSection } from "@/features/actions/selection-palette-store";
import {
  createWorkshopPartLineIssueAction,
  createWorkshopPartRequestCancelAction,
} from "@/features/actions/workshop-part-request-actions";
import { getErrorMessage } from "@/lib/error-utils";
import {
  blockingPartLines,
  partBlockerAction,
  partBlockerLabel,
} from "./part-blockers";

type PaletteEntry = { lineItemId: string; taskId: string; label: string };

function blockerEntries(
  order: Pick<WorkshopOrder, "tasks">,
  kind: "ISSUE" | "CANCEL_REQUEST",
): PaletteEntry[] {
  return (order.tasks ?? []).flatMap((task) =>
    blockingPartLines(order, task.id)
      .filter((line) => partBlockerAction(line) === kind)
      .map((line) => ({
        lineItemId: line.id,
        taskId: task.id,
        label: partBlockerLabel(line),
      })),
  );
}

/** Cmd+K on the order page: "Entnehmen" and "Anforderung stornieren" for the blocking parts of its tasks (AUT-2404). */
export function useOrderPartLinePalette(
  order: Pick<WorkshopOrder, "id" | "tasks">,
  isLocked: boolean,
) {
  const { t } = useTranslation("workshop");
  const access = useAccess();
  const allowed = canManageWorkshopTasks(access) && !isLocked;
  const issueMutation = useIssueWorkshopPartLine();
  const cancelMutation = useCancelWorkshopPartRequest();
  const { mutateAsync: issueMutate } = issueMutation;
  const { mutateAsync: cancelMutate } = cancelMutation;
  const issueEntries = useMemo(
    () => (allowed ? blockerEntries(order, "ISSUE") : []),
    [allowed, order],
  );
  const cancelEntries = useMemo(
    () => (allowed ? blockerEntries(order, "CANCEL_REQUEST") : []),
    [allowed, order],
  );
  const orderId = order.id;

  useEffect(() => {
    const run = async (
      action: () => Promise<unknown>,
      success: string,
      failed: string,
    ) => {
      try {
        await action();
        toast.success(success);
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, failed));
      }
    };
    const actions = [
      createWorkshopPartLineIssueAction({
        label: t("partBlockers.issue"),
        entries: issueEntries,
      }),
      createWorkshopPartRequestCancelAction({
        label: t("partBlockers.cancel"),
        entries: cancelEntries,
      }),
    ];
    const items = mapRegistryActionsToPalette(
      actions,
      access,
      {},
      {
        open: () => {},
        issue: (lineItemId: string) => {
          const entry = issueEntries.find(
            (candidate) => candidate.lineItemId === lineItemId,
          );
          if (!entry) return;
          void run(
            () => issueMutate({ orderId, taskId: entry.taskId, lineItemId }),
            t("partBlockers.issued"),
            t("partBlockers.issueFailed"),
          );
        },
        cancel: (lineItemId: string) =>
          void run(
            () => cancelMutate({ lineItemId }),
            t("partBlockers.cancelled"),
            t("partBlockers.cancelFailed"),
          ),
      },
      () => "",
    );
    publishSelectionPaletteSection(
      items.length > 0
        ? { heading: t("partBlockers.paletteHeading"), items }
        : null,
    );
    return () => publishSelectionPaletteSection(null);
  }, [
    access,
    cancelEntries,
    cancelMutate,
    issueEntries,
    issueMutate,
    orderId,
    t,
  ]);
}
