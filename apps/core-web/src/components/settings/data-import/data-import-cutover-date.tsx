import { useTranslation } from "react-i18next";

import { DateField } from "@/components/ui/date-field";
import { InfoHint } from "@/components/ui/info-hint";
import { Label } from "@/components/ui/label";

import type { ImportWizardOptions } from "./import-wizard-logic";

/** Opening stock: the day the stock counts from. The dry run needs it. */
export function DataImportCutoverDate(props: {
  entityType: string;
  options: ImportWizardOptions;
  onOptionsChange: (patch: Partial<ImportWizardOptions>) => void;
  /** True while the typed text is no date, so the run does not use the date typed before. */
  onInvalidChange: (invalid: boolean) => void;
}) {
  const { t } = useTranslation("settings");
  if (props.entityType !== "STOCK_OPENING_BALANCE") return null;
  return (
    <div className="max-w-xs space-y-2">
      <div className="flex items-center gap-2">
        <Label htmlFor="import-cutover-date">
          {t("dataImport.mapping.options.cutoverDate")} *
        </Label>
        <InfoHint label={t("dataImport.mapping.options.cutoverDateHintLabel")}>
          {t("dataImport.mapping.options.cutoverDateHint")}
        </InfoHint>
      </div>
      <DateField
        id="import-cutover-date"
        required
        value={props.options.cutover_date ?? ""}
        onChange={(iso) =>
          props.onOptionsChange({ cutover_date: iso || undefined })
        }
        onInvalidChange={props.onInvalidChange}
      />
    </div>
  );
}
