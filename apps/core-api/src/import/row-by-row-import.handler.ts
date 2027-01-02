import type { ImportEntityType, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type {
  ImportApplyInput,
  ImportApplyPreparation,
  ImportApplyRow,
  ImportDryRunInput,
  ImportTypeHandler,
} from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';

/** Shared shape of the handlers that plan a CSV in memory and write one row per transaction. */
export abstract class RowByRowImportHandler implements ImportTypeHandler {
  abstract readonly entityType: ImportEntityType;

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly audit: ImportAuditWriter,
    protected readonly rowRunner: RowByRowApplyRunner,
  ) {}

  prepareCreate(): Promise<void> {
    return Promise.resolve();
  }

  prepareApply(): Promise<ImportApplyPreparation> {
    return Promise.resolve({ vendor: null });
  }

  abstract planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]>;

  /**
   * Writes one planned row inside the transaction that also runs the freshness check. A handler that writes other
   * CREATE rows of the job with it returns their mapping ids, so the runner does not write them again.
   */
  protected abstract writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
    isLastAttempt: boolean,
  ): Promise<void | readonly string[]>;

  /**
   * Set-based form of `writeRow` for planned CREATE rows of a background apply. Returns the record id of each row
   * number. It must write exactly what `writeRow` writes, and fail as a whole when any row cannot be written: the
   * runner then rolls back and applies the rows one by one.
   */
  protected createRows?(
    tx: Prisma.TransactionClient,
    rows: ImportApplyRow[],
    input: ImportApplyInput,
  ): Promise<ReadonlyMap<number, string>>;

  /** The order rows are applied in. File order unless a handler needs another. */
  protected orderRows(
    rows: ImportApplyRow[],
    input: ImportApplyInput,
  ): ImportApplyRow[] {
    void input;
    return rows;
  }

  apply(input: ImportApplyInput): Promise<SerializedImportJob> {
    const rows =
      input.batchOptions?.stopAfterBatch && input.batchOptions.useApplySequence
        ? input.rows
        : this.orderRows(input.rows, input);
    return this.rowRunner.run(
      { ...input, rows },
      this.entityType,
      (tx, row, isLastAttempt = false) =>
        this.writeRow(tx, row, input, isLastAttempt),
      input.batchOptions,
      this.createRows &&
        ((tx, created) => this.createRows!(tx, created, input)),
    );
  }
}
