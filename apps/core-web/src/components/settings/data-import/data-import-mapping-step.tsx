import * as React from "react";
import { useTranslation } from "react-i18next";
import { RrpBasisSelect } from "./data-import-rrp-basis-select";
import { Loader2, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { DataImportCutoverDate } from "./data-import-cutover-date";
import { DataImportFileBrand } from "./data-import-file-brand";
import { DataImportCustomFieldsSection } from "./data-import-custom-fields-section";
import { DataImportMappingActions } from "./data-import-mapping-actions";
import { DataImportMappingTable } from "./data-import-mapping-table";
import type { DataImportNumberFormatProps } from "./data-import-number-format";
import { DataImportSkippedColumns } from "./data-import-skipped-columns";
import { formatImportColumn } from "./import-columns";
import {
  formatFieldLabel,
  type ImportEntityTypeUi,
  type ImportFieldDefinition,
} from "./import-field-labels";
import {
  fileBrandState,
  isCutoverDateMissing,
  type ImportWizardOptions,
} from "./import-wizard-logic";

type ImportOptionCheckboxProps = {
  id: string;
  label: string;
  checked: boolean | undefined;
  onCheckedChange: (checked: boolean) => void;
};

function ImportOptionCheckbox(props: ImportOptionCheckboxProps) {
  return (
    <Label className="flex max-sm:min-h-11 cursor-pointer items-center gap-2 text-sm font-normal">
      <Checkbox
        id={props.id}
        checked={props.checked}
        onCheckedChange={(checked) => props.onCheckedChange(checked === true)}
      />
      {props.label}
    </Label>
  );
}

/** These types always write what the file holds, so the options for existing records have no effect. */
const TYPES_WITHOUT_RECORD_OPTIONS: ReadonlySet<ImportEntityTypeUi> =
  new Set<ImportEntityTypeUi>([
    "PART_SITE_SETTING",
    "PART_SITE_HISTORY",
    "PART_SITE_MONTHLY_QUANTITY",
    "STOCK_OPENING_BALANCE",
  ]);

/** How rows treat existing records. */
function ExistingRecordOptions(
  props: Pick<
    DataImportMappingStepProps,
    "entityType" | "options" | "onOptionsChange"
  >,
) {
  const { t } = useTranslation("settings");
  if (TYPES_WITHOUT_RECORD_OPTIONS.has(props.entityType)) return null;
  return (
    <>
      <ImportOptionCheckbox
        id="import-opt-update-existing"
        label={t("dataImport.mapping.options.updateExisting")}
        checked={props.options.update_existing}
        onCheckedChange={(checked) =>
          props.onOptionsChange({ update_existing: checked })
        }
      />
      <ImportOptionCheckbox
        id="import-opt-fill-empty"
        label={t("dataImport.mapping.options.fillEmptyOnly")}
        checked={props.options.fill_empty_only}
        onCheckedChange={(checked) =>
          props.onOptionsChange({ fill_empty_only: checked })
        }
      />
    </>
  );
}

export type DataImportMappingStepProps = {
  entityType: ImportEntityTypeUi;
  fields: ImportFieldDefinition[];
  mapping: Record<string, string>;
  csvHeaders: string[];
  previewRows: string[][];
  skippedColumns: string[];
  options: ImportWizardOptions;
  /** Brands of the price list's supplier. */
  supplierBrands?: { id: number; name: string }[];
  missingRequired: string[];
  profiles: { id: string; name: string }[];
  profileName: string;
  onProfileNameChange: (name: string) => void;
  onLoadProfile: (profileId: string) => void;
  onSaveProfile: () => void;
  isSavingProfile: boolean;
  onMappingChange: (fieldKey: string, csvColumn: string) => void;
  onOptionsChange: (patch: Partial<ImportWizardOptions>) => void;
  onRunDryRun: () => void;
  isDryRunPending: boolean;
  uploadProgressPercent: number | null;
  canRunDryRun: boolean;
  numberFormat: {
    question: DataImportNumberFormatProps["question"] | null;
    isUnanswered: boolean;
    choose: DataImportNumberFormatProps["onChoose"];
  };
  onBack: () => void;
};

/** Wizard step 3: column mapping, import options and the preview of the uploaded file. */
export function DataImportMappingStep(props: DataImportMappingStepProps) {
  const { t } = useTranslation(["settings", "common"]);

  const handleStandardMappingChange = (fieldKey: string, csvColumn: string) => {
    if (csvColumn) {
      for (const [key, mappedColumn] of Object.entries(props.mapping)) {
        if (key.startsWith("custom_fields.") && mappedColumn === csvColumn) {
          props.onMappingChange(key, "");
        }
      }
    }
    props.onMappingChange(fieldKey, csvColumn);
  };

  const fileBrand = fileBrandState(props);
  const [dateInvalid, setDateInvalid] = React.useState(false);

  return (
    <section className="space-y-4" aria-labelledby="import-step-mapping">
      <h2 id="import-step-mapping" className="font-medium">
        {t("dataImport.mapping.title")}
      </h2>

      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="space-y-2 flex-1 max-w-xs">
          <Label htmlFor="import-profile-load">
            {t("dataImport.mapping.savedProfile")}
          </Label>
          <Select onValueChange={props.onLoadProfile}>
            <SelectTrigger id="import-profile-load">
              <SelectValue
                placeholder={t("dataImport.mapping.loadProfilePlaceholder")}
              />
            </SelectTrigger>
            <SelectContent>
              {props.profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {profile.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-1 gap-2 items-end">
          <div className="space-y-2 flex-1 max-w-xs">
            <Label htmlFor="import-profile-name">
              {t("dataImport.mapping.saveAs")}
            </Label>
            <Input
              id="import-profile-name"
              value={props.profileName}
              onChange={(event) =>
                props.onProfileNameChange(event.target.value)
              }
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={props.isSavingProfile}
            onClick={props.onSaveProfile}
          >
            {props.isSavingProfile ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {t("dataImport.mapping.saveProfile")}
          </Button>
        </div>
      </div>

      <DataImportMappingTable
        entityType={props.entityType}
        fields={props.fields}
        mapping={props.mapping}
        csvHeaders={props.csvHeaders}
        onMappingChange={handleStandardMappingChange}
      />

      {props.entityType === "CUSTOMER" || props.entityType === "VEHICLE" ? (
        <DataImportCustomFieldsSection
          entityType={props.entityType}
          unmappedHeaders={props.csvHeaders.filter(
            (header) =>
              !props.fields.some(
                (field) => props.mapping[field.key] === header,
              ),
          )}
          mapping={props.mapping}
          onMappingChange={props.onMappingChange}
        />
      ) : null}

      {props.missingRequired.length > 0 ? (
        <p className="text-sm text-destructive" role="alert">
          {t("dataImport.mapping.missingRequired", {
            fields: props.fields
              .filter((field) => props.missingRequired.includes(field.key))
              .map((field) => formatFieldLabel(props.entityType, field))
              .join(", "),
          })}
        </p>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 max-w-3xl">
        <ExistingRecordOptions {...props} />
        {props.entityType === "VEHICLE" ? (
          <ImportOptionCheckbox
            id="import-opt-allow-missing-vin"
            label={t("dataImport.mapping.options.allowMissingVin")}
            checked={props.options.allow_missing_vin}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ allow_missing_vin: checked })
            }
          />
        ) : null}
        {props.entityType === "CUSTOMER" ? (
          <ImportOptionCheckbox
            id="import-opt-invalid-vat-error"
            label={t("dataImport.mapping.options.invalidVatAsError")}
            checked={props.options.invalid_vat_as_error}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ invalid_vat_as_error: checked })
            }
          />
        ) : null}
        {props.entityType === "SUPPLIER_PRICE_LIST" ? (
          <ImportOptionCheckbox
            id="import-opt-create-catalog"
            label={t("dataImport.mapping.options.createCatalogItems")}
            checked={props.options.create_new_catalog_items}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ create_new_catalog_items: checked })
            }
          />
        ) : null}
        {props.entityType === "SUPPLIER_PRICE_LIST" ? (
          <ImportOptionCheckbox
            id="import-opt-use-as-part-price"
            label={t("dataImport.mapping.options.useAsPartPrice")}
            checked={props.options.use_as_part_price}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ use_as_part_price: checked })
            }
          />
        ) : null}
        {props.entityType === "SUPPLIER_PRICE_LIST" ? (
          <RrpBasisSelect
            id="import-opt-rrp-basis"
            isNet={Boolean(props.options.rrp_is_net)}
            onChange={(rrp_is_net) => props.onOptionsChange({ rrp_is_net })}
          />
        ) : null}
        {props.entityType === "TYRE_SET" ? (
          <ImportOptionCheckbox
            id="import-opt-include-returned-history"
            label={t("dataImport.mapping.options.includeReturnedHistory")}
            checked={props.options.include_returned_history}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ include_returned_history: checked })
            }
          />
        ) : null}
      </div>

      <DataImportCutoverDate
        entityType={props.entityType}
        options={props.options}
        onOptionsChange={props.onOptionsChange}
        onInvalidChange={setDateInvalid}
      />

      <DataImportFileBrand
        {...fileBrand}
        value={props.options.brand_id}
        onChange={(brand_id) => props.onOptionsChange({ brand_id })}
      />

      {props.previewRows.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">
            {t("dataImport.mapping.previewTitle")}
          </h3>
          <div className="overflow-x-auto border rounded-md max-h-64">
            <Table>
              <TableHeader>
                <TableRow>
                  {props.csvHeaders.map((header) => (
                    <TableHead
                      key={header}
                      className="whitespace-nowrap text-xs"
                    >
                      {formatImportColumn(header, t)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {props.previewRows.map((row, rowIndex) => (
                  <TableRow key={rowIndex}>
                    {props.csvHeaders.map((_, colIndex) => (
                      <TableCell
                        key={colIndex}
                        className="text-xs whitespace-nowrap"
                      >
                        {row[colIndex] ?? ""}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

      {props.isDryRunPending && props.uploadProgressPercent !== null ? (
        <div className="space-y-2 max-w-md">
          <p className="text-sm text-muted-foreground" role="status">
            {t("dataImport.mapping.uploadProgress", {
              percent: props.uploadProgressPercent,
            })}
          </p>
          <Progress
            value={props.uploadProgressPercent}
            aria-label={t("dataImport.mapping.uploadProgress", {
              percent: props.uploadProgressPercent,
            })}
          />
        </div>
      ) : null}

      <DataImportSkippedColumns columns={props.skippedColumns} />

      <DataImportMappingActions
        {...props}
        brandMissing={fileBrand.missing}
        dateMissing={isCutoverDateMissing(
          props.entityType,
          props.options,
          dateInvalid,
        )}
      />
    </section>
  );
}
