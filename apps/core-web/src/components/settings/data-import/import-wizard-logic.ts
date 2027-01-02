import { hasValidImportRow } from "./import-apply-button";
import type { ImportPriceCheck } from "./import-price-loss";
import type { ImportJob, ImportWizardOptions } from "@/api/imports";

export type { ImportWizardOptions };

export const DEFAULT_IMPORT_OPTIONS: ImportWizardOptions = {
  update_existing: false,
  fill_empty_only: false,
  allow_missing_vin: false,
  invalid_vat_as_error: false,
  create_new_catalog_items: false,
  use_as_part_price: false,
  rrp_is_net: false,
  confirm_unbranded_brand: false,
  include_returned_history: false,
};

/** Whether a price list needs the brand-of-the-file choice, and whether it is still missing. */
export function fileBrandState(input: {
  entityType: string;
  mapping: Record<string, string>;
  supplierBrands?: { id: number; name: string }[];
  options: ImportWizardOptions;
}): {
  shown: boolean;
  missing: boolean;
  supplierBrands: { id: number; name: string }[];
} {
  const supplierBrands = input.supplierBrands ?? [];
  const shown =
    input.entityType === "SUPPLIER_PRICE_LIST" && !input.mapping.brand;
  const missing =
    shown && supplierBrands.length > 1 && input.options.brand_id === undefined;
  return { shown, missing, supplierBrands };
}

/** Price list choices that change what the preview plans. */
export function supplierOptionsDiffer(
  planned: ImportWizardOptions,
  chosen: ImportWizardOptions,
): boolean {
  const flags = [
    "create_new_catalog_items",
    "use_as_part_price",
    "rrp_is_net",
    "confirm_unbranded_brand",
  ] as const;
  return (
    flags.some((flag) => Boolean(planned[flag]) !== Boolean(chosen[flag])) ||
    planned.brand_id !== chosen.brand_id
  );
}

function cutoverDateDiffers(
  job: ImportJob,
  chosen: ImportWizardOptions,
): boolean {
  if (job.entity_type !== "STOCK_OPENING_BALANCE") return false;
  return (
    ((job.options as ImportWizardOptions).cutover_date ?? "") !==
    (chosen.cutover_date ?? "")
  );
}

/** An opening stock dry run needs a date, and not the one typed before an unreadable entry. */
export function isCutoverDateMissing(
  entityType: string,
  options: ImportWizardOptions,
  typedInvalid: boolean,
): boolean {
  return (
    entityType === "STOCK_OPENING_BALANCE" &&
    (typedInvalid || !options.cutover_date)
  );
}

/** Only opening stock asks for a date; on other jobs it came from a manifest and is not restored. */
export function restoredCutoverDate(
  job: ImportJob,
): Pick<ImportWizardOptions, "cutover_date"> {
  const { cutover_date } = (job.options ?? {}) as ImportWizardOptions;
  return job.entity_type === "STOCK_OPENING_BALANCE" && cutover_date
    ? { cutover_date }
    : {};
}

export function isDryRunStale(params: {
  dryRunJob: ImportJob | null;
  mapping: Record<string, string>;
  options: ImportWizardOptions;
  fileFingerprint: string | null;
}): boolean {
  if (!params.dryRunJob) return false;
  if (!params.fileFingerprint) return true;
  if (params.dryRunJob.file_sha256 !== params.fileFingerprint) return true;

  const jobMapping = params.dryRunJob.mapping ?? {};
  const keys = new Set([
    ...Object.keys(jobMapping),
    ...Object.keys(params.mapping),
  ]);
  for (const key of keys) {
    if ((jobMapping[key] ?? "") !== (params.mapping[key] ?? "")) {
      return true;
    }
  }

  const jobOptions = params.dryRunJob.options as ImportWizardOptions;
  return (
    Boolean(jobOptions.update_existing) !== params.options.update_existing ||
    Boolean(jobOptions.fill_empty_only) !== params.options.fill_empty_only ||
    Boolean(jobOptions.allow_missing_vin) !==
      params.options.allow_missing_vin ||
    Boolean(jobOptions.invalid_vat_as_error) !==
      params.options.invalid_vat_as_error ||
    supplierOptionsDiffer(jobOptions, params.options) ||
    cutoverDateDiffers(params.dryRunJob, params.options) ||
    Boolean(jobOptions.include_returned_history) !==
      Boolean(params.options.include_returned_history) ||
    (jobOptions.vendor_id ?? "") !== (params.options.vendor_id ?? "")
  );
}

export function isDryRunExpired(job: ImportJob | null | undefined): boolean {
  if (!job) return false;
  const options = job.options as Record<string, unknown> | null | undefined;
  return options?.["cancel_reason"] === "expired";
}

export function isJobRowsPurged(job: ImportJob | null | undefined): boolean {
  if (!job) return false;
  const options = job.options as Record<string, unknown> | null | undefined;
  return options?.["rows_purged"] === true;
}

/**
 * Open-item snapshots are all-or-nothing: error rows of a dry run block the apply. Only a dry run counts: later error rows can be technical failures that a re-apply retries.
 */
export function isOpenItemSnapshotBlocked(
  job: {
    entity_type?: string;
    status?: string;
    totals?: { error?: number };
  } | null,
): boolean {
  return (
    job?.entity_type === "LEGACY_OPEN_ITEM" &&
    job.status === "DRY_RUN_DONE" &&
    (job.totals?.error ?? 0) > 0
  );
}

/** An applied open-item job with error rows never published its snapshot. */
export function isOpenItemSnapshotNotApplied(job: {
  entity_type: string;
  status: string;
  totals?: { error?: number };
}): boolean {
  return (
    job.entity_type === "LEGACY_OPEN_ITEM" &&
    job.status === "APPLIED" &&
    (job.totals?.error ?? 0) > 0
  );
}

export function canApplyImport(params: {
  dryRunJob: ImportJob | null;
  dryRunStale: boolean;
  isApplying: boolean;
}): boolean {
  if (!params.dryRunJob || params.isApplying) return false;
  if (isDryRunExpired(params.dryRunJob) || isJobRowsPurged(params.dryRunJob))
    return false;
  if (isOpenItemSnapshotBlocked(params.dryRunJob)) return false;
  if (params.dryRunJob.stalled && params.dryRunJob.status === "APPLYING") {
    return true;
  }
  if (params.dryRunJob.status === "APPLIED") {
    const technical = (
      params.dryRunJob.options as { technical_error_rows?: number }
    ).technical_error_rows;
    return (technical ?? 0) > 0;
  }
  // A failed apply is retryable from the wizard; the backend re-checks that the
  // upload and rows are still retained and rejects an ineligible job on apply.
  if (params.dryRunJob.status === "FAILED") {
    return true;
  }
  if (params.dryRunStale) return false;
  if (params.dryRunJob.status !== "DRY_RUN_DONE") return false;
  // Error rows are left out; the confirm dialog says how many.
  return hasValidImportRow(params.dryRunJob);
}

export type ImportRowFilter =
  "ALL" | "ERROR" | "CREATE" | "UPDATE" | "SKIP" | ImportPriceCheck;

/** Only price imports plan sales prices that can be filtered for losses. */
export function hasPriceFilters(entityType: string): boolean {
  return entityType === "SUPPLIER_PRICE_LIST" || entityType === "PART";
}

export function importRowQueryFromFilter(filter: ImportRowFilter): {
  action?: "CREATE" | "UPDATE" | "SKIP" | "ERROR";
  hasErrors: boolean;
  priceCheck?: ImportPriceCheck;
} {
  if (filter === "BELOW_COST" || filter === "NO_MARKUP") {
    return { priceCheck: filter, hasErrors: false };
  }
  if (filter === "ERROR") {
    return { hasErrors: true };
  }
  if (filter === "ALL") {
    return { hasErrors: false };
  }
  return { action: filter, hasErrors: false };
}
