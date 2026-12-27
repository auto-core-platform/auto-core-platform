import { useTranslation } from "react-i18next";
import type { ReplacementPreview } from "@/api/purchase-replacements";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REQUIRED_LABEL_CLASS } from "@/components/ui/required-label";
import { formatCurrency } from "@/lib/utils";
import type { PartDraft } from "./replacement-form";
import { FieldError, fieldInvalidProps } from "@/components/ui/field-error";
import { hasTooManyPriceDecimals } from "@/lib/unit-price";

function Field({
  id,
  label,
  value,
  onChange,
  decimal,
  required,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  decimal?: boolean;
  required?: boolean;
  error?: string | null;
}) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        inputMode={decimal ? "decimal" : undefined}
        aria-required={required || undefined}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="max-sm:min-h-11"
        {...fieldInvalidProps(`${id}-error`, error ?? null)}
      />
      <FieldError id={`${id}-error`} message={error ?? null} />
    </div>
  );
}

/** Part number of one new part; the catalog answers under the field. */
export function ReplacementNumberField({
  part,
  preview,
  onChange,
}: {
  part: PartDraft;
  preview: ReplacementPreview | undefined;
  onChange: (changes: Partial<PartDraft>) => void;
}) {
  const { t } = useTranslation("finance");
  const match = preview?.match;
  return (
    <div className="grid gap-1">
      <Field
        id={`replacement-number-${part.key}`}
        label={t("purchaseOrders.replacement.number")}
        value={part.number}
        onChange={(number) => onChange({ number })}
        required
      />
      {match ? (
        <p className="text-xs text-muted-foreground" data-testid="replacement-match">
          {t("purchaseOrders.replacement.match", { name: match.name, price: formatCurrency(Number(match.retailPrice)) })}
        </p>
      ) : null}
    </div>
  );
}

/** Quantity and prices of one new part; name and sales prices only when the catalog does not know it yet. */
export function ReplacementPartDetails({
  part,
  preview,
  onChange,
}: {
  part: PartDraft;
  preview: ReplacementPreview | undefined;
  onChange: (changes: Partial<PartDraft>) => void;
}) {
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("finance");
  const unknown = Boolean(part.number.trim() && preview && !preview.match);
  const id = (name: string) => `replacement-${name}-${part.key}`;
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field
          id={id("per-unit")}
          label={t("purchaseOrders.replacement.perUnit")}
          value={part.perUnit}
          onChange={(perUnit) => onChange({ perUnit })}
          decimal
          required
        />
        <Field
          id={id("cost")}
          label={t("purchaseOrders.replacement.unitCost")}
          value={part.unitCost}
          onChange={(unitCost) => onChange({ unitCost })}
          decimal
          error={hasTooManyPriceDecimals(part.unitCost) ? tCommon("inputErrors.unitPriceDecimals") : null}
        />
      </div>
      {unknown ? (
        <fieldset className="grid gap-3 rounded-md border p-3">
          <legend className="px-1 text-xs text-muted-foreground">{t("purchaseOrders.replacement.newArticle")}</legend>
          <Field
            id={id("name")}
            label={t("purchaseOrders.replacement.name")}
            value={part.name}
            onChange={(name) => onChange({ name })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              id={id("list")}
              label={t("purchaseOrders.replacement.listPrice")}
              value={part.listPrice}
              onChange={(listPrice) => onChange({ listPrice })}
              decimal
            />
            <Field
              id={id("sales")}
              label={t("purchaseOrders.replacement.salesPrice")}
              value={part.salesPrice}
              onChange={(salesPrice) => onChange({ salesPrice })}
              decimal
              required={!part.listPrice.trim()}
            />
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
