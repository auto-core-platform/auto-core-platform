import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import type { PurchaseOrderItem } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  COMPLAINT_REASONS,
  complaintExceeds,
  complaintQuantity,
  emptyComplaint,
  type ComplaintDraft,
  type ComplaintReason,
  type WrongPartDraft,
} from "./receive-complaints";
import { lineQuantityName, type ReceiveQuantities } from "./receive-quantities";

/** "Of which complained" under one receive line; the delivered quantity above includes these units. */
export function ReceiveComplaintFields({
  item,
  draft,
  delivered,
  onChange,
  surplusOnly = false,
}: {
  /** A full line: nothing is ordered any more, so only a surplus can be sent back. */
  surplusOnly?: boolean;
  item: PurchaseOrderItem;
  draft: ComplaintDraft | undefined;
  delivered: ReceiveQuantities;
  onChange: (itemId: string, draft: ComplaintDraft | undefined) => void;
}) {
  const { t } = useTranslation("finance");
  const id = useId();
  const name = lineQuantityName(item, t("shared.unknownItem"));
  if (!draft) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11"
        data-action-exempt="ui-state"
        aria-label={t("supplierReturns.receive.complainNamed", { item: name })}
        onClick={() => onChange(item.id, { ...emptyComplaint(), ...(surplusOnly && { reason: "SURPLUS" }) })}
      >
        {t("supplierReturns.receive.complain")}
      </Button>
    );
  }
  const complained = complaintQuantity(item, draft);
  const invalid = Number.isNaN(complained) || complaintExceeds(complained, delivered[item.id] ?? 0);
  return (
    <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-[8rem_1fr_auto] sm:items-center">
      <Input
        type="text"
        inputMode="decimal"
        className="min-h-11 text-right"
        placeholder="0"
        aria-label={t("supplierReturns.receive.quantityNamed", { item: name })}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        value={draft.text}
        onChange={(event) => onChange(item.id, { ...draft, text: event.target.value })}
      />
      <Select value={draft.reason} onValueChange={(reason) => onChange(item.id, { ...draft, reason: reason as ComplaintReason })}>
        <SelectTrigger className="min-h-11" aria-label={t("supplierReturns.receive.reasonNamed", { item: name })}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(surplusOnly ? (["SURPLUS"] as const) : COMPLAINT_REASONS).map((reason) => (
            <SelectItem key={reason} value={reason}>
              {t(`supplierReturns.reasons.${reason}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="min-h-11 min-w-11 justify-self-end"
        data-action-exempt="ui-state"
        aria-label={t("supplierReturns.receive.removeNamed", { item: name })}
        onClick={() => onChange(item.id, undefined)}
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </Button>
      {draft.reason !== "SURPLUS" && (
        <Label className="flex min-h-11 items-center gap-2 sm:col-span-3">
          <Checkbox checked={draft.keepOpen} onCheckedChange={(checked) => onChange(item.id, { ...draft, keepOpen: checked === true })} />
          {t("supplierReturns.receive.keepOpen")}
        </Label>
      )}
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive sm:col-span-3">
          {t("supplierReturns.receive.quantityError")}
        </p>
      )}
    </div>
  );
}

/** Parts in the parcel that are not on the order. */
export function ReceiveWrongParts({
  drafts,
  onChange,
}: {
  drafts: WrongPartDraft[];
  onChange: (drafts: WrongPartDraft[]) => void;
}) {
  const { t } = useTranslation("finance");
  const update = (key: number, patch: Partial<WrongPartDraft>) =>
    onChange(drafts.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  const add = () =>
    onChange([...drafts, { key: (drafts.at(-1)?.key ?? 0) + 1, partNumber: "", description: "", text: "1" }]);
  return (
    <div className="space-y-2 pb-4">
      {drafts.map((draft, index) => (
        <div key={draft.key} data-testid="wrong-part" className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1.5fr_6rem_auto] sm:items-center">
          <Input className="min-h-11" maxLength={100} placeholder={t("supplierReturns.receive.partNumber")} aria-label={t("supplierReturns.receive.partNumberNamed", { number: index + 1 })} value={draft.partNumber} onChange={(event) => update(draft.key, { partNumber: event.target.value })} />
          <Input className="min-h-11" maxLength={300} placeholder={t("supplierReturns.receive.partText")} aria-label={t("supplierReturns.receive.descriptionNamed", { number: index + 1 })} value={draft.description} onChange={(event) => update(draft.key, { description: event.target.value })} />
          <Input type="text" inputMode="decimal" className="min-h-11 text-right" aria-label={t("supplierReturns.receive.wrongQuantityNamed", { number: index + 1 })} value={draft.text} onChange={(event) => update(draft.key, { text: event.target.value })} />
          <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" data-action-exempt="ui-state" aria-label={t("supplierReturns.receive.removeWrong", { number: index + 1 })} onClick={() => onChange(drafts.filter((other) => other.key !== draft.key))}>
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={add}>
        <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
        {t("supplierReturns.receive.addWrong")}
      </Button>
    </div>
  );
}
