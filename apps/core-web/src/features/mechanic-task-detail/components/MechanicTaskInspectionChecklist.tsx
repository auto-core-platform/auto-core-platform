import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getPermissionAwareErrorMessage } from "@/lib/error-utils";
import {
  useMechanicTaskChecklist,
  useUpdateMechanicTaskChecklist,
} from "@/api/mechanic";
import { WorkshopTaskInspectionChecklistView } from "@/components/workshop/WorkshopTaskInspectionChecklistView";
import { useChecklistWaiting } from "../hooks/useChecklistWaiting";

export function MechanicTaskInspectionChecklist({
  taskId,
  readOnly = false,
  onWaitingChange,
}: {
  taskId: string;
  readOnly?: boolean;
  /** Input that is not on the server yet and would be lost on reload. */
  onWaitingChange?: (waiting: boolean) => void;
}) {
  const { t } = useTranslation("workshop");
  const checklistQuery = useMechanicTaskChecklist(taskId);
  const updateChecklist = useUpdateMechanicTaskChecklist();
  const { waiting, setUnsavedNotes } = useChecklistWaiting(taskId, onWaitingChange);

  async function saveItem(
    itemId: string,
    values: { passed?: boolean; notes?: string },
  ) {
    try {
      await updateChecklist.mutateAsync({
        taskId,
        items: [{ id: itemId, ...values }],
      });
      return true;
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t("mechanic.taskDetail.checklist.saveError")));
      return false;
    }
  }

  if (checklistQuery.isLoading)
    return (
      <p className="text-sm text-muted-foreground">{t("mechanic.taskDetail.checklist.loading")}</p>
    );
  if (checklistQuery.isError)
    return (
      <p className="text-sm text-destructive">
        {t("apiErrors.workshop.mechanic.loadChecklistFailed", { ns: "common" })}
      </p>
    );
  if (!checklistQuery.data) return null;
  return (
    <div className="space-y-2">
      <WorkshopTaskInspectionChecklistView
        checklist={checklistQuery.data}
        readOnly={readOnly}
        readOnlyAsText
        touchFriendly
        onSave={saveItem}
        onUnsavedNotesChange={setUnsavedNotes}
      />
      {waiting && (
        <p className="text-sm font-medium text-warning" role="status">
          {t("mechanic.taskDetail.saveState.waiting")}
        </p>
      )}
    </div>
  );
}
