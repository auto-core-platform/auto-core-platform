import type { TFunction } from "i18next";

import type { SourceCategoryDefinition } from "@/api/site-admin";

/** Fixed (backend-defined) source categories, translated by key. */
const FIXED_LABELS = {
  labor: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.labor"),
  manual_line: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.manual_line"),
  vehicle_margin: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.vehicle_margin"),
  core_charge: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.core_charge"),
  core_refund: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.core_refund"),
  altteil_vat: (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.altteil_vat"),
  "tax_case:IC_SUPPLY": (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.taxCaseIcSupply"),
  "tax_case:REVERSE_CHARGE": (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.taxCaseReverseCharge"),
  "tax_case:EXPORT": (t: TFunction<"settings">) =>
    t("legalEntities.profile.mappings.fixedCategories.taxCaseExport"),
  "tax_case:THIRD_COUNTRY_SERVICE": (t: TFunction<"settings">) =>
    t(
      "legalEntities.profile.mappings.fixedCategories.taxCaseThirdCountryService",
    ),
} as const;

function isFixedKey(key: string): key is keyof typeof FIXED_LABELS {
  return Object.hasOwn(FIXED_LABELS, key);
}

/** Fixed categories are translated by key; revenue-group names stay as delivered. */
export function getSourceCategoryLabel(
  category: Pick<SourceCategoryDefinition, "key" | "label">,
  t: TFunction<"settings">,
): string {
  return isFixedKey(category.key)
    ? FIXED_LABELS[category.key](t)
    : category.label;
}
