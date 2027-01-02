import type { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportJobTotals,
} from './import.types.js';
import type { SerializedImportJob } from './import-job.serializer.js';

/** A job row as loaded for apply. */
export type ImportApplyRow = {
  row_no: number;
  apply_seq?: number | null;
  action: ImportRowAction;
  entity_id: string | null;
  external_id: string | null;
  normalized_json: Prisma.JsonValue;
};

/** The job fields the apply stage reads. */
export type ImportApplyJob = {
  id: string;
  source_system: string;
  options_json: Prisma.JsonValue;
  /** Import field to CSV column; a row error names only a field the file maps. */
  mapping_json?: Prisma.JsonValue;
  totals_json?: Prisma.JsonValue;
};

export type VendorRef = { id: string; name: string };

/** What a handler resolves before the job is locked. Only supplier imports set a vendor. */
export type ImportApplyPreparation = { vendor: VendorRef | null };

export type ImportDryRunPlanBudget = {
  deadlineMs: number;
  rowNoOffset: number;
  /** When set, file row numbers for each parsed.rows index (sparse reconcile replans). */
  rowNumbers?: number[];
  nowMs?: () => number;
  /** Test hook invoked after each planned row. */
  onAfterRowPlanned?: () => void;
};

export type ImportDryRunInput = {
  tenantId: string;
  sourceSystem: string;
  mapping: Record<string, string>;
  options: ImportJobOptions;
  planBudget?: ImportDryRunPlanBudget;
  /**
   * Reads the whole upload in file order. Set when `parsed` is only a part of it (background
   * batch or reconcile unit); absent when `parsed` is the whole file.
   */
  fileSlices?: () => AsyncIterable<ParsedCsv>;
};

export type ImportApplyBatchOptions = {
  resumeAfterApplySeq?: number;
  stopAfterBatch?: boolean;
  hasMoreRowsAfterBatch?: boolean;
  /** Background apply uses apply_seq cursor and per-row Serializable commits. */
  useApplySequence?: boolean;
  maxApplySeq?: number;
  leaseToken?: string;
  /** Rows of one worker call. `IMPORT_APPLY_BATCH_SIZE` when absent. */
  batchSize?: number;
  chunkDeadlineMs?: number;
  onRowCommitted?: (
    tx: Prisma.TransactionClient,
    rowNo: number,
  ) => Promise<void>;
};

export type ImportApplyInput = {
  tenantId: string;
  job: ImportApplyJob;
  rows: ImportApplyRow[];
  actorUserId: string;
  effectiveOptions: ImportJobOptions;
  preparation: ImportApplyPreparation;
  batchOptions?: ImportApplyBatchOptions;
};

/**
 * One import type (customer, vehicle, supplier price list). ImportService picks a handler by
 * entity type and runs the same stages for each: prepare, plan, persist, then apply.
 */
export interface ImportTypeHandler {
  readonly entityType: ImportEntityType;

  /** The planner refuses groups that are too large itself; otherwise stored rows of such a group are not planned. */
  readonly limitsOwnGroups?: boolean;

  /** Rows per apply worker call. `IMPORT_APPLY_BATCH_SIZE` when the handler names none. */
  readonly applyBatchSize?: number;

  /** Runs before the dry run. Supplier imports resolve the vendor and store its id on options. */
  prepareCreate(
    tenantId: string,
    sourceSystem: string,
    options: ImportJobOptions,
    mapping: Record<string, string>,
  ): Promise<void>;

  /** Plans every parsed row against the tenant's current data. */
  planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]>;

  /** Runs after the job is stored. Returns the totals to report for the new job. */
  finishCreate?(input: {
    tenantId: string;
    jobId: string;
    rows: DryRunRowResult[];
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals>;

  /** Checks that run before the job is locked for apply. */
  prepareApply(input: {
    tenantId: string;
    job: ImportApplyJob;
    rows: ImportApplyRow[];
    applyOptions?: ImportJobOptions;
    effectiveOptions: ImportJobOptions;
    /** Set when a worker prepares one row batch of a job that already passed the pre-lock checks. */
    inWorker?: boolean;
  }): Promise<ImportApplyPreparation>;

  /**
   * Runs inside the transaction that locks a dry-run job for apply, after the status change
   * succeeded. Only there may the apply request still change the planned rows.
   */
  onDryRunLocked?(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; jobId: string; options: ImportJobOptions },
  ): Promise<void>;

  /** Applies the rows of a locked job and returns the applied job. */
  apply(input: ImportApplyInput): Promise<SerializedImportJob>;
}
