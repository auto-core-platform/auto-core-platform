import { useInspectionTranslation } from "@/lib/i18n/inspection-wording";
import { Link } from "react-router-dom";
import type { AuditLog } from "@/api/audit";
import {
  auditEntityHref,
  auditEntityLabel,
  isAuditEntityDeleted,
} from "./audit-entity-target";

const SHORT_ID_LENGTH = 8;

/** Singleton records whose type name is already the label (no "unknown" marker). */
const FIXED_LABEL_TYPES: ReadonlySet<string> = new Set(["FinanceSettings"]);

/** Audit row object: readable name linked to the record; deleted records show the name without a link. */
export function AuditEntityCell({ log }: { log: AuditLog }) {
  const { t } = useInspectionTranslation("settings");
  const label = auditEntityLabel(log);
  const href = auditEntityHref(log);
  // A DELETE row already carries the status badge; only the other rows of a deleted record need the marker.
  const deletedMarker = log.entityDeleted === true && log.action !== "DELETE";
  const typeName = t(`auditLogs.entityTypes.${log.entityType}`, {
    defaultValue: log.entityType,
  });
  // Never a raw UUID as main text: without a label the type name stands in, marked deleted or unknown.
  const fallback = FIXED_LABEL_TYPES.has(log.entityType)
    ? typeName
    : `${typeName} (${isAuditEntityDeleted(log) ? t("auditLogs.entityDeleted") : t("auditLogs.entityUnknown")})`;
  const text = label || fallback;
  return (
    <div
      className="flex min-w-0 max-w-[200px] flex-col"
      data-testid="audit-entity-cell"
    >
      {href ? (
        <Link
          to={href}
          className="inline-flex min-h-11 items-center truncate text-xs font-medium text-primary hover:underline"
          title={log.entityId}
          onClick={(event) => event.stopPropagation()}
        >
          {text}
        </Link>
      ) : (
        <span
          className="truncate text-xs font-medium text-foreground"
          title={log.entityId}
        >
          {text}
          {deletedMarker && label ? ` (${t("auditLogs.entityDeleted")})` : ""}
        </span>
      )}
      {label || !FIXED_LABEL_TYPES.has(log.entityType) ? (
        <span
          className="truncate font-mono text-xs text-muted-foreground"
          title={log.entityId}
        >
          {log.entityId.slice(0, SHORT_ID_LENGTH)}
        </span>
      ) : null}
    </div>
  );
}
