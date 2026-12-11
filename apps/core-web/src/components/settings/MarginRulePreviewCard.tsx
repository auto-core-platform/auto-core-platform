import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { MarginRulePreview } from "@/api/types";
import { usePreviewMarginRule } from "@/api/margin-rules";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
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

/** Parses "12,35" or "12.35"; returns null for empty or invalid input. */
export function parseDecimalInput(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (normalized === "") return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function PreviewResult({
  result,
  cost,
}: {
  result: MarginRulePreview;
  cost: number;
}) {
  const { t } = useTranslation("settings");
  const name = result.rule_name ?? "";
  let text: string;
  if (!result.matched) {
    text = t("marginRules.preview.resultNoRule");
  } else if (result.retail_price == null || result.raw_price == null) {
    text = t("marginRules.preview.resultNoPrice", { name });
  } else {
    const rounding = result.rounding ?? "NONE";
    const shared = {
      name,
      raw: formatCurrency(result.raw_price),
      rounding: t(`marginRules.roundingShort.${rounding}`).toLowerCase(),
      retail: formatCurrency(result.retail_price),
    };
    text =
      result.basis === "RRP"
        ? t("marginRules.preview.resultRrp", shared)
        : t("marginRules.preview.resultMarkup", {
            ...shared,
            cost: formatCurrency(cost),
            factor: formatNumber(1 + (result.markup_percent ?? 0) / 100, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 4,
            }),
          });
  }
  return (
    <p
      role="status"
      aria-label={t("marginRules.preview.resultLabel")}
      className="text-sm font-medium"
    >
      {text}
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

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const costValue = parseDecimalInput(cost);
    if (costValue == null || costValue <= 0) {
      setCostError(true);
      return;
    }
    setCostError(false);
    const rrpValue = parseDecimalInput(rrp);
    preview.mutate(
      {
        cost: costValue,
        ...(rrpValue != null && rrpValue > 0 ? { rrp: rrpValue } : {}),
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
              <Input
                id="preview-cost"
                inputMode="decimal"
                className="min-h-11"
                value={cost}
                aria-invalid={costError}
                onChange={(e) => setCost(e.target.value)}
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
              <Input
                id="preview-rrp"
                inputMode="decimal"
                className="min-h-11"
                value={rrp}
                onChange={(e) => setRrp(e.target.value)}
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
          {preview.data ? (
            <PreviewResult
              result={preview.data}
              cost={preview.variables?.cost ?? 0}
            />
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
