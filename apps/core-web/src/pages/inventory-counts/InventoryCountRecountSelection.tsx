import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  InventoryCount,
  InventoryCountLine,
  InventoryCountStatus,
} from "@/api/inventory-counts";
import { useAccess } from "@/access/use-access";
import { usePublishMountedRecordActions } from "@/features/actions/use-current-record-actions";
import { RegistryActionButton } from "@/features/actions/RegistryActionButton";
import { createInventoryCountRecountSelectionActions } from "@/features/actions/inventory-count-actions";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { getErrorMessage } from "@/lib/error-utils";
import { lineDifference } from "./inventory-count-logic";

/** Lines a reviewer can still send back: not yet flagged for a recount. */
function isRecountable(line: InventoryCountLine): boolean {
  return !line.recountRequested;
}

/** Lines with a counted difference that are not flagged yet (the bulk "select all differences" target). */
function recountableDifferences(
  lines: readonly InventoryCountLine[],
): string[] {
  return lines
    .filter((line) => isRecountable(line) && (lineDifference(line) ?? 0) !== 0)
    .map((line) => line.id);
}

/** Selection of lines to send back in one step; ids of lines that are gone or already flagged drop out. */
export function useRecountSelection(
  lines: readonly InventoryCountLine[],
  status: InventoryCountStatus,
) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // A new round (status change) starts without ticks from the last one.
  useEffect(() => setChosen(new Set()), [status]);
  const valid = new Set(lines.filter(isRecountable).map((line) => line.id));
  const selected = [...chosen].filter((id) => valid.has(id));
  const toggle = (lineId: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(lineId);
      else next.delete(lineId);
      return next;
    });
  return {
    selected,
    isSelected: (lineId: string) => selected.includes(lineId),
    toggle,
    setAll: (ids: string[]) => setChosen(new Set(ids)),
    clear: () => setChosen(new Set()),
  };
}

export type RecountSelection = ReturnType<typeof useRecountSelection>;

export function RecountCheckbox({
  line,
  selection,
}: {
  line: InventoryCountLine;
  selection: RecountSelection;
}) {
  const { t } = useTranslation("inventory");
  if (!isRecountable(line)) return null;
  return (
    <span
      className="inline-flex min-h-11 min-w-11 items-center justify-center"
     
    >
      <Checkbox
        checked={selection.isSelected(line.id)}
        onCheckedChange={(next) => selection.toggle(line.id, next === true)}
        aria-label={t("inventoryCounts.detail.selectLine", {
          sku: line.sku,
          location: line.locationCode,
        })}
        data-testid="inventory-count-recount-select"
      />
    </span>
  );
}

/** One bulk action for the whole count: select lines (or all differences), then send them back together. */
export function RecountSelectionBar({
  lines,
  count: countRef,
  selection,
  visible,
  onRequestRecount,
  disabled,
}: {
  lines: readonly InventoryCountLine[];
  count: Pick<InventoryCount, "id" | "countNumber">;
  selection: RecountSelection;
  visible: boolean;
  onRequestRecount: (lineIds: string[]) => Promise<unknown>;
  disabled: boolean;
}) {
  const { t } = useTranslation("inventory");
  const access = useAccess();
  const reasonId = useId();
  const actions = useMemo(
    () => createInventoryCountRecountSelectionActions(t),
    [t],
  );
  const count = selection.selected.length;
  const differenceCount = recountableDifferences(lines).length;
  const record = useMemo(
    () => ({ id: countRef.id, selectedCount: count, differenceCount }),
    [countRef.id, count, differenceCount],
  );
  const latest = useRef({ lines, selection, onRequestRecount });
  useEffect(() => {
    latest.current = { lines, selection, onRequestRecount };
  });
  const context = useMemo(
    () => ({
      selectDifferences: () =>
        latest.current.selection.setAll(
          recountableDifferences(latest.current.lines),
        ),
      clearSelection: () => latest.current.selection.clear(),
      requestSelected: () => {
        const { selection: current, onRequestRecount: send } = latest.current;
        send(current.selected).then(current.clear, (error: unknown) => {
          toast.error(
            getErrorMessage(error, t("inventoryCounts.errors.recountFailed")),
          );
        });
      },
    }),
    [t],
  );
  const records = useMemo(() => [record], [record]);
  const paletteDefinitions = useMemo(
    () => (visible ? [actions.selectDifferences, actions.requestSelected] : []),
    [visible, actions],
  );
  usePublishMountedRecordActions(
    "inventory_count",
    records,
    paletteDefinitions,
    context,
    access,
    countRef.countNumber,
  );
  const reason =
    count === 0 ? t("inventoryCounts.detail.recountSelectHint") : null;
  if (!visible) return null;
  return (
    <div className="space-y-1" data-testid="inventory-count-recount-bar">
      <div className="flex flex-wrap items-center gap-2">
        <RegistryActionButton
          action={actions.selectDifferences}
          record={record}
          runContext={context}
          access={access}
          showIcon={false}
          className="min-h-11"
          disabled={disabled}
        />
        <RegistryActionButton
          action={actions.clearSelection}
          record={record}
          runContext={context}
          access={access}
          variant="ghost"
          showIcon={false}
          className="min-h-11"
        />
        <RegistryActionButton
          action={actions.requestSelected}
          record={record}
          runContext={context}
          access={access}
          variant="default"
          showIcon={false}
          className="min-h-11"
          disabled={disabled}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          data-testid="inventory-count-recount-selected"
        />
      </div>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  );
}
