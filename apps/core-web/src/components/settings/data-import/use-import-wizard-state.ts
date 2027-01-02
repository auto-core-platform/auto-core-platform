import * as React from "react";

import type { PriceLossAcceptance } from "./data-import-loss-acceptance";
import {
  useAcceptedRows,
  usePriceLossAcceptance,
} from "./use-price-loss-acceptance";

import type { ImportJob } from "@/api/imports";

import { skippedImportColumns } from "./import-columns";
import {
  getImportFieldsForEntity,
  type ImportEntityTypeUi,
  type ImportFieldDefinition,
} from "./import-field-labels";
import { validateRequiredMappings } from "./import-mapping-suggest";
import {
  DEFAULT_IMPORT_OPTIONS,
  isDryRunStale,
  type ImportRowFilter,
  type ImportWizardOptions,
  restoredCutoverDate,
} from "./import-wizard-logic";

export type ImportCsvSelection = {
  file: File | null;
  headers: string[];
  previewRows: string[][];
  filledColumns?: string[];
  fingerprint: string | null;
  mapping: Record<string, string>;
  encodingConverted?: boolean;
};

export const EMPTY_CSV_SELECTION: ImportCsvSelection = {
  file: null,
  headers: [],
  previewRows: [],
  fingerprint: null,
  mapping: {},
};

export type ImportWizardState = {
  step: number;
  setStep: (step: number) => void;
  entityType: ImportEntityTypeUi;
  setEntityType: (entityType: ImportEntityTypeUi) => void;
  selectedVendorId: string;
  setSelectedVendorId: (vendorId: string) => void;
  clearVendorSelection: () => void;
  file: File | null;
  setFile: (file: File | null) => void;
  csvHeaders: string[];
  previewRows: string[][];
  /** Columns with content that no field reads. */
  skippedColumns: string[];
  fileFingerprint: string | null;
  encodingConverted: boolean;
  mapping: Record<string, string>;
  setMapping: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  resetMapping: () => void;
  options: ImportWizardOptions;
  setOptions: React.Dispatch<React.SetStateAction<ImportWizardOptions>>;
  updateOptions: (patch: Partial<ImportWizardOptions>) => void;
  updateOptionsKeepingDryRun: (patch: Partial<ImportWizardOptions>) => void;
  rowFilter: ImportRowFilter;
  setRowFilter: (filter: ImportRowFilter) => void;
  rowsPage: number;
  setRowsPage: (page: number) => void;
  dryRunJob: ImportJob | null;
  appliedJob: ImportJob | null;
  setDryRunJob: (job: ImportJob | null) => void;
  setAppliedJob: (job: ImportJob | null) => void;
  profileName: string;
  setProfileName: (name: string) => void;
  acceptAllPriceJumps: boolean;
  setAcceptAllPriceJumps: React.Dispatch<React.SetStateAction<boolean>>;
  priceLosses: PriceLossAcceptance;
  acceptedRowNumbers: number[];
  fields: ImportFieldDefinition[];
  missingRequired: string[];
  dryRunStale: boolean;
  resetDryRun: () => void;
  toggleRowAcceptance: (rowNo: number, accepted: boolean) => void;
  applyCsvSelection: (selection: ImportCsvSelection) => void;
  applyDryRunResult: (job: ImportJob) => void;
  syncBackgroundJobProgress: (job: ImportJob) => void;
  hydrateFromJob: (job: ImportJob) => void;
  applyAppliedResult: (job: ImportJob) => void;
};

/**
 * Owns the pure client-side state of the import wizard: step, entity, file,
 * mapping, options and the dry-run/apply results.
 */
export function useImportWizardState(params: {
  initialEntityType: ImportEntityTypeUi;
  initialVendorId?: string;
}): ImportWizardState {
  const [step, setStep] = React.useState(1);
  const [entityType, setEntityType] = React.useState<ImportEntityTypeUi>(
    params.initialEntityType,
  );
  const [selectedVendorId, setSelectedVendorId] = React.useState<string>(
    params.initialVendorId ?? "",
  );
  const [file, setFile] = React.useState<File | null>(null);
  const [fileFingerprint, setFileFingerprint] = React.useState<string | null>(
    null,
  );
  const [encodingConverted, setEncodingConverted] = React.useState(false);
  const [csvHeaders, setCsvHeaders] = React.useState<string[]>([]);
  const [previewRows, setPreviewRows] = React.useState<string[][]>([]);
  const [filledColumns, setFilledColumns] = React.useState<string[]>([]);
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [options, setOptions] = React.useState<ImportWizardOptions>({
    ...DEFAULT_IMPORT_OPTIONS,
    vendor_id: params.initialVendorId ?? undefined,
  });
  const [rowFilter, setRowFilter] = React.useState<ImportRowFilter>("ALL");
  const [rowsPage, setRowsPage] = React.useState(1);
  const [dryRunJob, setDryRunJob] = React.useState<ImportJob | null>(null);
  const [appliedJob, setAppliedJob] = React.useState<ImportJob | null>(null);
  const [profileName, setProfileName] = React.useState("");
  const [acceptAllPriceJumps, setAcceptAllPriceJumps] = React.useState(false);
  const [acceptedRowNumbers, setAcceptedRowNumbers, toggleRowAcceptance] =
    useAcceptedRows();
  const { priceLosses, resetPriceLosses } = usePriceLossAcceptance();

  const fields = React.useMemo(
    () => getImportFieldsForEntity(entityType),
    [entityType],
  );
  const missingRequired = validateRequiredMappings(mapping, fields);
  const dryRunStale = isDryRunStale({
    dryRunJob,
    mapping,
    options,
    fileFingerprint,
  });

  React.useEffect(() => {
    setRowsPage(1);
  }, [rowFilter, dryRunJob?.id]);

  const resetDryRun = React.useCallback(() => {
    setDryRunJob(null);
    setAppliedJob(null);
    setAcceptAllPriceJumps(false);
    setAcceptedRowNumbers([]);
    resetPriceLosses();
  }, [resetPriceLosses, setAcceptedRowNumbers]);

  const resetMapping = React.useCallback(() => {
    setMapping({});
  }, []);

  const clearVendorSelection = React.useCallback(() => {
    setSelectedVendorId("");
    setOptions((prev) => ({
      ...prev,
      vendor_id: undefined,
      brand_id: undefined,
    }));
  }, []);

  const updateOptions = React.useCallback(
    (patch: Partial<ImportWizardOptions>) => {
      setOptions((prev) => ({ ...prev, ...patch }));
      resetDryRun();
    },
    [resetDryRun],
  );

  const updateOptionsKeepingDryRun = React.useCallback(
    (patch: Partial<ImportWizardOptions>) => {
      setOptions((prev) => ({ ...prev, ...patch }));
    },
    [],
  );

  const applyCsvSelection = React.useCallback(
    (selection: ImportCsvSelection) => {
      setFile(selection.file);
      setCsvHeaders(selection.headers);
      setPreviewRows(selection.previewRows);
      setFilledColumns(selection.filledColumns ?? []);
      setFileFingerprint(selection.fingerprint);
      setEncodingConverted(selection.encodingConverted ?? false);
      setMapping(selection.mapping);
    },
    [],
  );

  const applyDryRunResult = React.useCallback(
    (job: ImportJob) => {
      setDryRunJob(job);
      setFileFingerprint(job.file_sha256);
      setAppliedJob(null);
      setAcceptAllPriceJumps(false);
      setAcceptedRowNumbers([]);
      resetPriceLosses();
      setStep(4);
      setRowFilter("ALL");
      setRowsPage(1);
    },
    [resetPriceLosses, setAcceptedRowNumbers],
  );

  const syncBackgroundJobProgress = React.useCallback(
    (job: ImportJob) => {
      setDryRunJob(job);
      if (job.status === "APPLIED" || job.status === "FAILED") {
        setAppliedJob(job);
        setStep(5);
        return;
      }
      if (job.status === "CANCELLED") {
        setAppliedJob(null);
        setStep(4);
        return;
      }
      if (job.status === "APPLYING") {
        if (job.progress?.phase === "apply") {
          setAppliedJob(job);
          setStep(5);
          return;
        }
        setAppliedJob(null);
        setStep(4);
        return;
      }
      if (job.status === "DRY_RUN_DONE") {
        applyDryRunResult(job);
      }
    },
    [applyDryRunResult],
  );

  /**
   * Restores the saved wizard context of a job opened from history or `?job=` so a finished dry run
   * is applicable again: mapping, options, file fingerprint and vendor come from the stored job,
   * then the status decides the step. This runs once per selected job, so it also clears the
   * previous job's local upload (file, headers, preview) and price-jump approvals — neither is
   * persisted per job, and carrying them across jobs would let one file's CSV or price approvals
   * leak into another. Re-running a saved job therefore requires selecting its file again. Later
   * polling of the same job goes through `syncBackgroundJobProgress`, which keeps these intact.
   */
  const hydrateFromJob = React.useCallback(
    (job: ImportJob) => {
      const jobOptions = (job.options ?? {}) as ImportWizardOptions;
      const restoredOptions: ImportWizardOptions = {
        ...DEFAULT_IMPORT_OPTIONS,
        update_existing: Boolean(jobOptions.update_existing),
        fill_empty_only: Boolean(jobOptions.fill_empty_only),
        allow_missing_vin: Boolean(jobOptions.allow_missing_vin),
        invalid_vat_as_error: Boolean(jobOptions.invalid_vat_as_error),
        create_new_catalog_items: Boolean(jobOptions.create_new_catalog_items),
        use_as_part_price: Boolean(jobOptions.use_as_part_price),
        rrp_is_net: Boolean(jobOptions.rrp_is_net),
        confirm_unbranded_brand: Boolean(jobOptions.confirm_unbranded_brand),
        ...(jobOptions.brand_id != null
          ? { brand_id: jobOptions.brand_id }
          : {}),
        include_returned_history: Boolean(jobOptions.include_returned_history),
        ...(jobOptions.price_jump_threshold_percent != null
          ? {
              price_jump_threshold_percent:
                jobOptions.price_jump_threshold_percent,
            }
          : {}),
        ...(jobOptions.vendor_id ? { vendor_id: jobOptions.vendor_id } : {}),
        ...restoredCutoverDate(job),
      };
      setFile(null);
      setCsvHeaders([]);
      setPreviewRows([]);
      setFilledColumns([]);
      setAcceptAllPriceJumps(false);
      setAcceptedRowNumbers([]);
      resetPriceLosses();
      setMapping((job.mapping ?? {}) as Record<string, string>);
      setOptions(restoredOptions);
      setSelectedVendorId(restoredOptions.vendor_id ?? "");
      setFileFingerprint(job.file_sha256 ?? null);
      syncBackgroundJobProgress(job);
    },
    [syncBackgroundJobProgress, resetPriceLosses, setAcceptedRowNumbers],
  );

  const applyAppliedResult = React.useCallback((job: ImportJob) => {
    setAppliedJob(job);
    setDryRunJob(job);
    setStep(5);
  }, []);

  return {
    step,
    setStep,
    entityType,
    setEntityType,
    selectedVendorId,
    setSelectedVendorId,
    clearVendorSelection,
    file,
    setFile,
    csvHeaders,
    previewRows,
    skippedColumns: skippedImportColumns(filledColumns, mapping),
    fileFingerprint,
    encodingConverted,
    mapping,
    setMapping,
    resetMapping,
    options,
    setOptions,
    updateOptions,
    updateOptionsKeepingDryRun,
    rowFilter,
    setRowFilter,
    rowsPage,
    setRowsPage,
    dryRunJob,
    appliedJob,
    setDryRunJob,
    setAppliedJob,
    profileName,
    setProfileName,
    acceptAllPriceJumps,
    setAcceptAllPriceJumps,
    priceLosses,
    acceptedRowNumbers,
    fields,
    missingRequired,
    dryRunStale,
    resetDryRun,
    toggleRowAcceptance,
    applyCsvSelection,
    applyDryRunResult,
    syncBackgroundJobProgress,
    hydrateFromJob,
    applyAppliedResult,
  };
}
