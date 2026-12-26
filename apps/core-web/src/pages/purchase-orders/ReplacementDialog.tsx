import { canReplaceLine } from "@/features/actions/purchase-replacement-predicates";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  useReplacementPreviews,
  useReplacePart,
  type ReplacementPreview,
  type ReplacementRequest,
} from "@/api/purchase-replacements";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";
import { SubmitButtonPending } from "@/components/data-table/data-table-states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getErrorBody, getErrorCode, getErrorMessage } from "@/lib/error-utils";
import { formatCurrency } from "@/lib/utils";
import {
  buildReplacement,
  emptyPart,
  initialDraft,
  isKnownSuccessor,
  MAX_PART_ROWS,
  successorRequest,
  type PartDraft,
  type ReplacementDraft,
} from "./replacement-form";
import { BilledGoodsComplaintDialog, useBilledGoodsComplaint } from "./BilledGoodsComplaint";
import { ApprovedPriceNote, ReplacementOptions } from "./ReplacementOptions";
import { ReplacementNumberField, ReplacementPartDetails } from "./ReplacementPartFields";

type PriceQuestion = { request: ReplacementRequest; oldPrice: number; newPrice: number };

/** The previews of the typed numbers, once typing has paused; a row still being typed has none. */
function usePreviews(orderId: string, itemId: string, parts: PartDraft[]) {
  const numbers = parts.map((part) => part.number.trim());
  const settled: string[] = JSON.parse(useDebouncedValue(JSON.stringify(numbers), 300));
  const queries = useReplacementPreviews(orderId, itemId, numbers.map((_, index) => settled[index] ?? ""));
  return {
    previews: numbers.map((number, index) => (number === (settled[index] ?? "") ? queries[index]?.data : undefined)),
    base: queries[0]?.data,
    failed: queries.some((query) => query.isError),
  };
}

/** Saving, and what the server asks back: which customer price applies, a complaint for billed goods. */
function useReplacementSave(orderId: string, onDone: () => void) {
  const { t } = useTranslation("finance");
  const replace = useReplacePart();
  const [question, setQuestion] = useState<PriceQuestion | null>(null);
  const complaint = useBilledGoodsComplaint();
  const save = (request: ReplacementRequest) =>
    replace.mutate(
      { orderId, request },
      {
        onSuccess: () => {
          toast.success(t("purchaseOrders.replacement.saved"));
          onDone();
        },
        onError: (error) => {
          if (getErrorCode(error) === "PURCHASE_REPLACEMENT_PRICE_CHOICE_REQUIRED") {
            const params = getErrorBody(error)?.params;
            setQuestion({ request, oldPrice: Number(params?.oldPrice), newPrice: Number(params?.newPrice) });
            return;
          }
          if (complaint.offer(error, () => save({ ...request, complaintForBilledGoods: true }))) return;
          toast.error(getErrorMessage(error, t("purchaseOrders.replacement.saveFailed")));
        },
      },
    );
  return { save, question, clearQuestion: () => setQuestion(null), complaint, isPending: replace.isPending };
}

function PriceChoice({
  question,
  disabled,
  onChoose,
}: {
  question: PriceQuestion;
  disabled: boolean;
  onChoose: (request: ReplacementRequest) => void;
}) {
  const { t } = useTranslation("finance");
  const choices = [
    ["KEEP", "purchaseOrders.replacement.keepPrice", question.oldPrice],
    ["NEW", "purchaseOrders.replacement.newPrice", question.newPrice],
  ] as const;
  return (
    <div role="alert" className="grid gap-2 rounded-md border border-warning p-3" data-testid="replacement-price-choice">
      <p className="text-sm font-medium">{t("purchaseOrders.replacement.priceQuestion")}</p>
      <div className="flex flex-wrap gap-2">
        {choices.map(([priceDecision, label, price]) => (
          <Button
            key={priceDecision}
            variant="outline"
            className="min-h-11"
            disabled={disabled}
            data-action-id={ENTITY_ACTION_IDS.purchaseOrderReplacePart}
            onClick={() => onChoose({ ...question.request, priceDecision })}
          >
            {t(label, { price: formatCurrency(price) })}
          </Button>
        ))}
      </div>
    </div>
  );
}

function KindChoice({
  part,
  kind,
  onChoose,
}: {
  part: string;
  kind: ReplacementDraft["kind"];
  onChoose: (kind: "replacement" | "wrong") => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{t("purchaseOrders.replacement.kindQuestion", { part })}</p>
      <div className="flex flex-wrap gap-2">
        {(["replacement", "wrong"] as const).map((value) => (
          <Button
            key={value}
            variant={kind === value ? "default" : "outline"}
            aria-pressed={kind === value}
            className="min-h-11"
            data-action-exempt="ui-state"
            onClick={() => onChoose(value)}
          >
            {t(`purchaseOrders.replacement.kinds.${value}`)}
          </Button>
        ))}
      </div>
      {kind === "wrong" ? (
        <p className="text-sm text-muted-foreground" data-testid="replacement-wrong-hint">
          {t("purchaseOrders.replacement.wrongHint", { part })}
        </p>
      ) : null}
    </div>
  );
}

function SuccessorProposal({
  preview,
  disabled,
  onApply,
}: {
  preview: ReplacementPreview | undefined;
  disabled: boolean;
  onApply: (successorId: string) => void;
}) {
  const { t } = useTranslation("finance");
  const successor = preview?.successor;
  if (!successor) return null;
  return (
    <div className="grid gap-2 rounded-md bg-muted p-3" data-testid="replacement-successor">
      <p className="text-sm">
        {t("purchaseOrders.replacement.successor", { sku: successor.sku, name: successor.name })}
      </p>
      <Button
        className="min-h-11 justify-self-start"
        disabled={disabled}
        data-action-id={ENTITY_ACTION_IDS.purchaseOrderReplacePart}
        onClick={() => onApply(successor.catalogItemId)}
      >
        {t("purchaseOrders.replacement.apply", { sku: successor.sku })}
      </Button>
    </div>
  );
}

/** Quantities, prices and options once it is clear that the new number replaces the ordered part. */
function ReplacementFields({
  draft,
  previews,
  part: orderedSku,
  otherLines,
  customer,
  onChange,
}: {
  draft: ReplacementDraft;
  previews: (ReplacementPreview | undefined)[];
  part: string;
  otherLines: PurchaseOrderItem[];
  customer: ReplacementPreview["customer"] | undefined;
  onChange: (changes: Partial<ReplacementDraft>) => void;
}) {
  const { t } = useTranslation("finance");
  const changePart = (key: number, changes: Partial<PartDraft>) =>
    onChange({ parts: draft.parts.map((part) => (part.key === key ? { ...part, ...changes } : part)) });
  return (
    <>
      <div className="grid gap-1">
        <Label htmlFor="replacement-units" className={REQUIRED_LABEL_CLASS}>
          {t("purchaseOrders.replacement.units", { part: orderedSku })}
        </Label>
        <Input
          id="replacement-units"
          inputMode="decimal"
          aria-required="true"
          value={draft.units}
          onChange={(event) => onChange({ units: event.target.value })}
          className="max-sm:min-h-11"
        />
      </div>
      {draft.parts.map((part, index) => (
        <div key={part.key} className="grid gap-3">
          {index > 0 ? (
            <ReplacementNumberField part={part} preview={previews[index]} onChange={(changes) => changePart(part.key, changes)} />
          ) : null}
          <ReplacementPartDetails part={part} preview={previews[index]} onChange={(changes) => changePart(part.key, changes)} />
        </div>
      ))}
      {draft.parts.length < MAX_PART_ROWS ? (
        <Button
          variant="outline"
          className="min-h-11 justify-self-start"
          data-action-exempt="ui-state"
          onClick={() => onChange({ parts: [...draft.parts, emptyPart(draft.parts.length)] })}
        >
          {t("purchaseOrders.replacement.addPart")}
        </Button>
      ) : null}
      <ReplacementOptions draft={draft} otherLines={otherLines} onChange={onChange} />
      <ApprovedPriceNote customer={customer} />
    </>
  );
}

/** What the typed number means: the known successor needs no question, any other one does. */
function numberState(number: string, preview: ReplacementPreview | undefined, kind: ReplacementDraft["kind"]) {
  const known = isKnownSuccessor(number, preview);
  const asksKind = Boolean(number.trim()) && !known;
  return {
    asksKind,
    isReplacement: known || (asksKind && kind === "replacement"),
    wrong: asksKind && kind === "wrong",
  };
}

function ReplacementFooter({
  built,
  hideSubmit,
  pending,
  onSubmit,
  onClose,
}: {
  built: ReturnType<typeof buildReplacement>;
  /** Nothing to save for a wrong delivery; with a price question the two price buttons save. */
  hideSubmit: boolean;
  pending: boolean;
  onSubmit: (request: ReplacementRequest) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("finance");
  const reason = built.reason ? t(`purchaseOrders.replacement.reasons.${built.reason}`) : null;
  return (
    <DialogFooter>
      <Button variant="outline" className="min-h-11" onClick={onClose}>
        {t("actions.cancel")}
      </Button>
      {hideSubmit ? null : (
        <div className="grid gap-1 sm:justify-items-end">
          <SubmitButtonPending
            pending={pending}
            label={t("purchaseOrders.replacement.submit")}
            onClick={() => built.value && onSubmit(built.value)}
            disabled={built.value === null}
            describedBy={disabledReasonDescribedBy("replacement-reason", reason)}
            className="min-h-11"
          />
          <DisabledReason id="replacement-reason" reason={reason} />
        </div>
      )}
    </DialogFooter>
  );
}

/** The ordered part, and whether its previews could not be loaded. */
function OrderedPart({ item, failed }: { item: PurchaseOrderItem; failed: boolean }) {
  const { t } = useTranslation("finance");
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {item.catalog_item?.sku} · {item.catalog_item?.name}
      </p>
      {failed ? <p role="alert" className="text-sm text-destructive">{t("purchaseOrders.replacement.loadFailed")}</p> : null}
    </>
  );
}

function ReplacementForm({
  po,
  item,
  onClose,
}: {
  po: PurchaseOrder;
  item: PurchaseOrderItem;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("finance");
  const [draft, setDraft] = useState(() => initialDraft(item, i18n.language));
  const { previews, base, failed } = usePreviews(po.id, item.id, draft.parts);
  const { save, question, clearQuestion, complaint, isPending } = useReplacementSave(po.id, onClose);
  const sku = item.catalog_item?.sku ?? "";

  const change = (changes: Partial<ReplacementDraft>) => {
    clearQuestion();
    setDraft((previous) => ({ ...previous, ...changes }));
  };
  const changePart = (key: number, changes: Partial<PartDraft>) =>
    change({ parts: draft.parts.map((part) => (part.key === key ? { ...part, ...changes } : part)) });

  const [first] = draft.parts;
  const { asksKind, isReplacement, wrong } = numberState(first.number, base, draft.kind);
  const built = buildReplacement(draft, previews, item, po.items, i18n.language);
  const otherLines = po.items.filter((line) => line.id !== item.id && canReplaceLine(po.status, line));

  return (
    <DialogContent fullScreenOnPhone className="max-w-lg" aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{t("purchaseOrders.replacement.title")}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-4">
        <OrderedPart item={item} failed={failed} />
        {first.number ? null : (
          <SuccessorProposal
            preview={base}
            disabled={isPending}
            onApply={(successorId) => save(successorRequest(item, successorId, draft.source))}
          />
        )}
        <ReplacementNumberField part={first} preview={previews[0]} onChange={(changes) => changePart(first.key, changes)} />
        {asksKind ? <KindChoice part={sku} kind={draft.kind} onChoose={(kind) => change({ kind })} /> : null}
        {isReplacement ? (
          <ReplacementFields
            draft={draft}
            previews={previews}
            part={sku}
            otherLines={otherLines}
            customer={base?.customer}
            onChange={change}
          />
        ) : null}
        {question ? <PriceChoice question={question} disabled={isPending} onChoose={save} /> : null}
      </div>

      <ReplacementFooter
        built={built}
        hideSubmit={wrong || Boolean(question)}
        pending={isPending}
        onSubmit={save}
        onClose={onClose}
      />
      <BilledGoodsComplaintDialog complaint={complaint} />
    </DialogContent>
  );
}

/** AUT-4581: record that the supplier confirms or delivers another part number than the one ordered. */
export function ReplacementDialog({
  po,
  itemId,
  onClose,
}: {
  po: PurchaseOrder;
  itemId: string | null;
  onClose: () => void;
}) {
  const item = po.items.find((line) => line.id === itemId);
  const open = Boolean(item && canReplaceLine(po.status, item));
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && item ? <ReplacementForm key={item.id} po={po} item={item} onClose={onClose} /> : null}
    </Dialog>
  );
}
