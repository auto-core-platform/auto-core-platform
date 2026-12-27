import type { FocusEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { INSPECTION_NOTES_MAX_LENGTH } from "@/constants/field-limits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useChecklistNotes } from "./useChecklistNotes";

export type InspectionChecklistData = {
  title: string;
  items: Array<{
    id: string;
    label_snapshot: string;
    passed: boolean | null;
    notes: string | null;
    /** Template flag; a required item without a verdict is marked and reported. */
    is_required?: boolean;
  }>;
};

export type InspectionChecklistViewLabels = {
  sectionAriaLabel: string;
  description?: string;
  passButton: string;
  failButton: string;
  /** Bulk action label; the bulk button renders only when this and onPassAll are set. */
  passAllButton?: string;
  passAriaLabel: (itemLabel: string) => string;
  failAriaLabel: (itemLabel: string) => string;
  noteAriaLabel: (itemLabel: string) => string;
  notePlaceholder?: string;
  /** Inline reason shown on a required item that still has no verdict. */
  requiredError?: string;
};

type Props = {
  checklist: InspectionChecklistData;
  readOnly?: boolean;
  /** Read-only rows show the verdict and note as text instead of disabled controls. */
  readOnlyAsText?: boolean;
  /** Locks the controls while a server-confirmed save runs; optimistic callers leave it unset. */
  saving?: boolean;
  /** When true, pass/fail and note controls meet the 44px tablet touch target. */
  touchFriendly?: boolean;
  labels?: InspectionChecklistViewLabels;
  /** Shows the required error on every open required item (set after a "Weiter" attempt). */
  showRequiredErrors?: boolean;
  /** Moves focus to the first item's first enabled control once, on mount. */
  autoFocusFirst?: boolean;
  /** Sets every item without a verdict to OK; items already marked Mangel stay untouched. */
  onPassAll?: (itemIds: string[]) => Promise<void>;
  /** Reports whether a typed note is not saved yet. */
  onUnsavedNotesChange?: (unsaved: boolean) => void;
  /** Resolves false when the values were not saved; a typed note then stays in its field. */
  onSave: (
    itemId: string,
    values: { passed?: boolean; notes?: string },
  ) => Promise<boolean>;
};

type InspectionItem = InspectionChecklistData['items'][number];

type InspectionItemRowProps = {
  item: InspectionItem;
  note: ReturnType<ReturnType<typeof useChecklistNotes>>;
  labels: InspectionChecklistViewLabels;
  readOnly: boolean;
  saving: boolean;
  touchFriendly: boolean;
  /** True after "Weiter" was attempted: every open required item shows its error. */
  attempted: boolean;
  onSave: (values: { passed: boolean }) => Promise<boolean>;
};

function isMissingVerdict(item: InspectionItem, readOnly: boolean, requiredError?: string) {
  return Boolean(requiredError) && !readOnly && item.is_required === true && item.passed === null;
}

function ItemLabel({ label, error }: { label: string; error?: string }) {
  return (
    <div>
      <span className="text-sm">
        {label}
        {error && (
          <span className="text-destructive" aria-hidden="true">
            {" *"}
          </span>
        )}
      </span>
      {error && (
        <p className="text-xs text-destructive" data-testid="check-in-item-required-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** A finished record: the stored verdict and note, without any control (AUT-3203). */
function RecordedItemRow({ item, labels }: { item: InspectionItem; labels: InspectionChecklistViewLabels }) {
  const { t } = useTranslation("workshop");
  const verdict =
    item.passed === null
      ? t("inspection.checklist.unset")
      : item.passed
        ? labels.passButton
        : labels.failButton;
  return (
    <li data-inspection-item={item.id} className="grid gap-1 rounded border p-2 sm:grid-cols-[1fr_auto] sm:items-center">
      <span className="text-sm">{item.label_snapshot}</span>
      <span className={item.passed === false ? "text-sm font-semibold text-destructive" : "text-sm font-semibold"}>
        {verdict}
      </span>
      {item.notes ? (
        <p className="break-words text-sm text-muted-foreground sm:col-span-2">{item.notes}</p>
      ) : null}
    </li>
  );
}

/**
 * An item counts as "left" only after the user worked with it (pointer or key) and focus then
 * moved to another element. Programmatic focus, tapping elsewhere, or leaving the window never count.
 */
function useLeftAfterUse() {
  const [used, setUsed] = useState(false);
  const [left, setLeft] = useState(false);
  const markUsed = () => setUsed(true);
  const rowHandlers = {
    onPointerDown: markUsed,
    onKeyDown: markUsed,
    onBlur: (event: FocusEvent<HTMLLIElement>) => {
      const next = event.relatedTarget as Node | null;
      if (used && next && document.hasFocus() && !event.currentTarget.contains(next)) setLeft(true);
    },
  };
  return { left, rowHandlers };
}

function NoteField({
  item,
  note,
  labels,
  disabled,
  touchFriendly,
}: Pick<InspectionItemRowProps, "item" | "note" | "labels" | "touchFriendly"> & { disabled: boolean }) {
  const { t } = useTranslation("workshop");
  return (
    <>
      <Input
        className={touchFriendly ? "sm:col-span-2 min-h-11" : "sm:col-span-2"}
        aria-label={labels.noteAriaLabel(item.label_snapshot)}
        placeholder={labels.notePlaceholder}
        maxLength={INSPECTION_NOTES_MAX_LENGTH}
        value={note.value}
        disabled={disabled}
        onChange={(event) => note.onChange(event.target.value)}
        onBlur={note.onBlur}
      />
      {note.changedTo !== undefined && (
        <p
          className="break-words text-sm text-destructive sm:col-span-2"
          role="alert"
          data-testid="inspection-note-changed"
        >
          {t("orderHeader.pickup.changed", { value: note.changedTo || t("orderDetail.conflict.empty") })}
        </p>
      )}
    </>
  );
}

function InspectionItemRow({
  item,
  note,
  labels,
  readOnly,
  saving,
  touchFriendly,
  attempted,
  onSave,
}: InspectionItemRowProps) {
  const disabled = readOnly || saving;
  const buttonProps = touchFriendly
    ? { size: "default" as const, className: "min-h-11" }
    : { size: "sm" as const, className: undefined };
  const { left, rowHandlers } = useLeftAfterUse();
  const missingVerdict = (left || attempted) && isMissingVerdict(item, readOnly, labels.requiredError);

  return (
    <li
      {...rowHandlers}
      data-inspection-item={item.id}
      className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_auto] sm:items-center">
      <ItemLabel label={item.label_snapshot} error={missingVerdict ? labels.requiredError : undefined} />
      <div className="flex gap-2">
        <Button
          type="button"
          {...buttonProps}
          variant={item.passed === true ? "default" : "outline"}
          aria-label={labels.passAriaLabel(item.label_snapshot)}
          disabled={disabled}
          onClick={() => void onSave({ passed: true })}
        >
          {labels.passButton}
        </Button>
        <Button
          type="button"
          {...buttonProps}
          variant={item.passed === false ? "destructive" : "outline"}
          aria-label={labels.failAriaLabel(item.label_snapshot)}
          disabled={disabled}
          onClick={() => void onSave({ passed: false })}
        >
          {labels.failButton}
        </Button>
      </div>
      <NoteField item={item} note={note} labels={labels} disabled={disabled} touchFriendly={touchFriendly} />
    </li>
  );
}

/** Focuses the first enabled control of the list once, when enabled. */
function useInitialFocus(enabled: boolean) {
  const listRef = useRef<HTMLUListElement>(null);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!enabled || focusedRef.current) return;
    focusedRef.current = true;
    // Never steal focus from a field the user already works in.
    const active = document.activeElement;
    if (active && active !== document.body) return;
    listRef.current
      ?.querySelector<HTMLButtonElement>("li button:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, [enabled]);

  return listRef;
}

function PassAllButton({
  label,
  visible,
  unsetIds,
  saving,
  touchFriendly,
  onPassAll,
}: {
  label?: string;
  visible: boolean;
  unsetIds: string[];
  saving: boolean;
  touchFriendly: boolean;
  onPassAll?: (itemIds: string[]) => Promise<void>;
}) {
  if (!visible || !onPassAll || !label || unsetIds.length === 0) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className={touchFriendly ? "min-h-11" : undefined}
      disabled={saving}
      onClick={() => void onPassAll(unsetIds)}
    >
      {label}
    </Button>
  );
}

export function WorkshopTaskInspectionChecklistView({
  checklist,
  readOnly = false,
  readOnlyAsText = false,
  saving = false,
  touchFriendly = false,
  labels,
  autoFocusFirst = false,
  showRequiredErrors = false,
  onPassAll,
  onUnsavedNotesChange,
  onSave,
}: Props) {
  const { t } = useTranslation("workshop");
  const noteOf = useChecklistNotes((itemId, notes) => onSave(itemId, { notes }), onUnsavedNotesChange);
  const listRef = useInitialFocus(autoFocusFirst && !readOnly);

  const defaultLabels = useMemo<InspectionChecklistViewLabels>(
    () => ({
      sectionAriaLabel: t("inspection.checklist.aria"),
      description: t("inspection.checklist.hint"),
      passButton: t("inspection.checklist.ok"),
      failButton: t("inspection.checklist.defect"),
      passAriaLabel: (itemLabel) =>
        t("inspection.checklist.okAria", { label: itemLabel }),
      failAriaLabel: (itemLabel) =>
        t("inspection.checklist.defectAria", { label: itemLabel }),
      noteAriaLabel: (itemLabel) =>
        t("inspection.checklist.noteAria", { label: itemLabel }),
      notePlaceholder: t("inspection.checklist.notePlaceholder"),
    }),
    [t],
  );

  const resolvedLabels = labels ?? defaultLabels;
  const unsetIds = checklist.items.filter((item) => item.passed === null).map((item) => item.id);

  return (
    <section
      aria-label={resolvedLabels.sectionAriaLabel}
      className="space-y-3 rounded-md border p-3"
    >
      <div>
        <h3 className="text-sm font-semibold">{checklist.title}</h3>
        {resolvedLabels.description ? (
          <p className="text-xs text-muted-foreground">{resolvedLabels.description}</p>
        ) : null}
      </div>
      <PassAllButton
        label={resolvedLabels.passAllButton}
        visible={Boolean(onPassAll) && !readOnly}
        unsetIds={unsetIds}
        saving={saving}
        touchFriendly={touchFriendly}
        onPassAll={onPassAll}
      />
      <ul ref={listRef} className="space-y-2">
        {checklist.items.map((item) =>
          readOnly && readOnlyAsText ? (
            <RecordedItemRow key={item.id} item={item} labels={resolvedLabels} />
          ) : (
            <InspectionItemRow
              key={item.id}
              item={item}
              note={noteOf(item)}
              labels={resolvedLabels}
              readOnly={readOnly}
              saving={saving}
              touchFriendly={touchFriendly}
              attempted={showRequiredErrors}
              onSave={(values) => onSave(item.id, values)}
            />
          ),
        )}
      </ul>
    </section>
  );
}
