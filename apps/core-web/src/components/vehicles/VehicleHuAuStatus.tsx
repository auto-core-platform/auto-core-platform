import { useTranslation } from "react-i18next";
import { formatIsoMonth } from "@/lib/format/display";
import type { components } from "@/api/generated/openapi";
import { PickerlStatusBadge } from "./PickerlStatusBadge";

/** The German HU/AU state on the vehicle page; nothing without a date (AUT-4309). */
export function VehicleHuAuStatus({
  due,
}: {
  due: components["schemas"]["PickerlDueDto"] | undefined;
}) {
  const { t } = useTranslation("vehicles");
  if (!due?.due_month) return null;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2"
      data-testid="vehicle-hu-au"
    >
      <span className="text-muted-foreground">{t("huAu.title")}</span>
      <span className="flex items-center gap-2">
        <span className="tabular-nums">{formatIsoMonth(due.due_month)}</span>
        <PickerlStatusBadge status={due.status} />
      </span>
    </div>
  );
}
