import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getPermissionAwareErrorMessage } from "@/lib/error-utils";
import {
  useUpdateWorkshopTaskChecklist,
  useWorkshopTaskChecklist,
} from "@/api/workshop";
import { WorkshopTaskInspectionChecklistView } from "./WorkshopTaskInspectionChecklistView";
import { InspectionCatalogueReferencePicker } from "./InspectionCatalogueReferencePicker";

type Props = { orderId: string; taskId: string; readOnly?: boolean };

export function WorkshopTaskInspectionChecklist({
  orderId,
  taskId,
  readOnly = false,
}: Props) {
  const { t } = useTranslation("workshop");
  const checklistQuery = useWorkshopTaskChecklist(orderId, taskId);
  const updateChecklist = useUpdateWorkshopTaskChecklist();

  async function saveItem(
    itemId: string,
    values: { passed?: boolean; notes?: string },
  ) {
    try {
      await updateChecklist.mutateAsync({
        orderId,
        taskId,
        items: [{ id: itemId, ...values }],
      });
      return true;
    } catch (error: unknown) {
      // The API answers a refusal with English validation text, so only the status-based copy (403) replaces the translated fallback.
      toast.error(getPermissionAwareErrorMessage(error, t("inspection.checklist.saveError")));
      return false;
    }
  }

  if (checklistQuery.isLoading)
    return (
      <p className="text-sm text-muted-foreground">{t("inspection.checklist.loading")}</p>
    );
  if (checklistQuery.isError || !checklistQuery.data)
    return (
      <p className="text-sm text-destructive">
        {t("inspection.checklist.loadFailed")}
      </p>
    );
  return (
    <div className="space-y-4">
      <WorkshopTaskInspectionChecklistView
        checklist={checklistQuery.data}
        readOnly={readOnly}
        onSave={saveItem}
      />
      <InspectionCatalogueReferencePicker
        inspectionId={checklistQuery.data.id}
        orderId={orderId}
        taskId={taskId}
        readOnly={readOnly}
      />
    </div>
  );
}
