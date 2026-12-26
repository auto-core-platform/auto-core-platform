import * as React from "react";
import type { TFunction } from "i18next";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { MarginRulePreview } from "@/api/types";
import { usePreviewMarginRule } from "@/api/margin-rules";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoHint } from "@/components/ui/info-hint";
import { MoneyInput } from "@/components/ui/money-input";
import { readAmount } from "@/lib/amount-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/error-utils";
import { formatCurrency, formatNumber } from "@/lib/format";

interface NamedOption {
  id: number;
  name: string;
}

interface MarginRulePreviewCardProps {
  brands: NamedOption[];
  revenueGroups: NamedOption[];
}

const ANY = "__none__";

type Translate = TFunction<"settings">;

type PricedPreview = MarginRulePreview & {
  raw_price: number;
  raw_price_gross: number;
  retail_price: number;
  retail_price_gross: number;
};

function isPriced(result: MarginRulePreview): result is PricedPreview {
  return result.retail_price != null;
}

function calculationLine(t: Translate, result: PricedPreview): string {
  const shared = {
    name: result.rule_name ?? "",
    raw: formatCurrency(result.raw_price),
    rawGross: formatCurrency(result.raw_price_gross),
    rate: formatNumber(result.tax_rate),
  };
  if (result.basis === "RRP") {
    return t("marginRules.preview.resultRrp", shared);
  }
  return t("marginRules.preview.resultMarkup", {
    ...shared,
    cost: formatCurrency(result.cost),
    factor: formatNumber(1 + (result.markup_percent ?? 0) / 100, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }),
  });
}

/** The customer price the rounding produced, with its net amount. */
function finalLine(t: Translate, result: PricedPreview): string {
  const rounding = result.rounding ?? "NONE";
  return t("marginRules.preview.resultFinal", {
    rounding: t(`marginRules.roundingShort.${rounding}`).toLowerCase(),
    gross: formatCurrency(result.retail_price_gross),
    retail: formatCurrency(result.retail_price),
  });
}

function previewLines(t: Translate, result: MarginRulePreview): string[] {
  if (!result.matched) return [t("marginRules.preview.resultNoRule")];
  if (!isPriced(result)) {
    const name = result.rule_name ?? "";
    return [t("marginRules.preview.resultNoPrice", { name })];
  }
  return [calculationLine(t, result), finalLine(t, result)];
}

function PreviewResult({ result }: { result: MarginRulePreview }) {
  const { t } = useTranslation("settings");
  const lines = previewLines(t, result);
  return (
    <p
      role="status"
      aria-label={t("marginRules.preview.resultLabel")}
      className="text-sm font-medium"
    >
      {lines.map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
    </p>
  );
}

export function MarginRulePreviewCard({
  brands,
  revenueGroups,
}: MarginRulePreviewCardProps) {
  const { t } = useTranslation("settings");
  const preview = usePreviewMarginRule();
  const [cost, setCost] = React.useState("");
  const [rrp, setRrp] = React.useState("");
  const [brandId, setBrandId] = React.useState(ANY);
  const [revenueGroupId, setRevenueGroupId] = React.useState(ANY);
  const [costError, setCostError] = React.useState(false);
  const [submitted, setSubmitted] = React.useState(false);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    const costValue = readAmount(cost);
    const rrpValue = readAmount(rrp);
    // Unreadable text is flagged by the field itself; this message covers empty and zero.
    setCostError(costValue === null || costValue === 0);
    if (!costValue || rrpValue === undefined) return;
    preview.mutate(
      {
        cost: costValue,
        ...(rrpValue ? { rrp: rrpValue } : {}),
        ...(brandId !== ANY ? { brand_id: Number(brandId) } : {}),
        ...(revenueGroupId !== ANY
          ? { revenue_group_id: Number(revenueGroupId) }
          : {}),
      },
      {
        onError: (error) =>
          toast.error(getErrorMessage(error, t("marginRules.preview.failed"))),
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-1.5">
          <CardTitle className="text-base font-medium">
            {t("marginRules.preview.title")}
          </CardTitle>
          <InfoHint label={t("marginRules.preview.infoAria")}>
            {t("marginRules.preview.info")}
          </InfoHint>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="preview-cost">
                {t("marginRules.preview.cost")}
              </Label>
              <MoneyInput
                id="preview-cost"
                className="min-h-11"
                value={cost}
                onValueChange={(text, edited) => {
                  if (edited) setCostError(false);
                  setCost(text);
                }}
                showError={submitted}
                aria-invalid={costError || undefined}
              />
              {costError ? (
                <p className="text-sm text-destructive">
                  {t("marginRules.preview.costInvalid")}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="preview-rrp">
                {t("marginRules.preview.rrp")}
              </Label>
              <MoneyInput
                id="preview-rrp"
                className="min-h-11"
                value={rrp}
                onValueChange={setRrp}
                showError={submitted}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="preview-brand">
                {t("marginRules.preview.brand")}
              </Label>
              <Select value={brandId} onValueChange={setBrandId}>
                <SelectTrigger id="preview-brand" className="min-h-11">
                  <SelectValue placeholder={t("marginRules.form.allBrands")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>
                    {t("marginRules.form.allBrands")}
                  </SelectItem>
                  {brands.map((b) => (
                    <SelectItem key={b.id} value={String(b.id)}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="preview-revenue-group">
                {t("marginRules.preview.revenueGroup")}
              </Label>
              <Select value={revenueGroupId} onValueChange={setRevenueGroupId}>
                <SelectTrigger id="preview-revenue-group" className="min-h-11">
                  <SelectValue
                    placeholder={t("marginRules.form.allRevenueGroups")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>
                    {t("marginRules.form.allRevenueGroups")}
                  </SelectItem>
                  {revenueGroups.map((g) => (
                    <SelectItem key={g.id} value={String(g.id)}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button
            type="submit"
            variant="outline"
            className="min-h-11"
            disabled={preview.isPending}
          >
            {preview.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : null}
            {t("marginRules.preview.submit")}
          </Button>
          {preview.data ? <PreviewResult result={preview.data} /> : null}
        </form>
      </CardContent>
    </Card>
  );
}
