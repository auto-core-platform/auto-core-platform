import { useTranslation } from "react-i18next";
import type { ReplacementPreview, ReplacementSource } from "@/api/purchase-replacements";
import type { PurchaseOrderItem } from "@/api/types";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/utils";
import { openRemainder } from "./ReceiveQuantityInput";
import { canRemember, type ReplacementDraft } from "./replacement-form";

const SOURCES: ReplacementSource[] = ["SUPPLIER_CONFIRMATION", "GOODS_RECEIPT", "MANUAL"];

/** Several old parts become one: other open lines of the order that the new part replaces as well. */
function OtherLines({
  lines,
  others,
  onChange,
}: {
  lines: PurchaseOrderItem[];
  others: Record<string, string>;
  onChange: (others: Record<string, string>) => void;
}) {
  const { t } = useTranslation("finance");
  if (lines.length === 0) return null;
  const toggle = (line: PurchaseOrderItem, checked: boolean) => {
    const next = { ...others };
    if (checked) next[line.id] = String(openRemainder(line));
    else delete next[line.id];
    onChange(next);
  };
  return (
    <fieldset className="grid gap-1">
      <legend className="text-sm font-medium">{t("purchaseOrders.replacement.alsoReplaces")}</legend>
      {lines.map((line) => {
        const id = `replacement-other-${line.id}`;
        const label = `${line.catalog_item?.sku ?? ""} ${line.catalog_item?.name ?? ""}`.trim();
        return (
          <div key={line.id} className="flex min-h-11 items-center gap-2">
            <Checkbox id={id} checked={line.id in others} onCheckedChange={(checked) => toggle(line, checked === true)} />
            <Label htmlFor={id} className="flex-1">
              {label}
            </Label>
            {line.id in others ? (
              <Input
                aria-label={t("purchaseOrders.replacement.unitsOf", { part: label })}
                inputMode="decimal"
                value={others[line.id]}
                onChange={(event) => onChange({ ...others, [line.id]: event.target.value })}
                className="w-20 text-right max-sm:min-h-11"
              />
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
}

export function ReplacementOptions({
  draft,
  otherLines,
  onChange,
}: {
  draft: ReplacementDraft;
  otherLines: PurchaseOrderItem[];
  onChange: (changes: Partial<ReplacementDraft>) => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <>
      <OtherLines lines={otherLines} others={draft.others} onChange={(others) => onChange({ others })} />
      <div className="grid gap-1">
        <Label htmlFor="replacement-source">{t("purchaseOrders.replacement.source")}</Label>
        <Select value={draft.source} onValueChange={(source) => onChange({ source: source as ReplacementSource })}>
          <SelectTrigger id="replacement-source" className="max-sm:min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SOURCES.map((source) => (
              <SelectItem key={source} value={source}>
                {t(`purchaseOrders.replacement.sources.${source}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {canRemember(draft) ? (
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox
            id="replacement-remember"
            checked={draft.remember}
            onCheckedChange={(checked) => onChange({ remember: checked === true })}
          />
          <Label htmlFor="replacement-remember">{t("purchaseOrders.replacement.remember")}</Label>
        </div>
      ) : null}
    </>
  );
}

/** What happens to the customer price of the linked job or counter order. */
export function ApprovedPriceNote({ customer }: { customer: ReplacementPreview["customer"] | undefined }) {
  const { t } = useTranslation("finance");
  if (!customer?.approved) return null;
  return (
    <p className="rounded-md bg-muted p-3 text-sm" data-testid="replacement-approved-price">
      {t("purchaseOrders.replacement.approvedPrice", {
        price: formatCurrency(Number(customer.unitPrice)),
        document: customer.documentNumber,
      })}
    </p>
  );
}
