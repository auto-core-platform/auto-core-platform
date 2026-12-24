import type { Prisma } from '@prisma/client';
import { readErrorCause } from '../common/prisma/is-retryable-transaction-error.js';
import { setGuardedPriceTxALockTimeout } from '../inventory/guarded-price-operation-locks.js';
import {
  coerceWriteRowToDomainError,
  ImportRowDomainError,
  ImportRowGroupError,
  isRowLevelApplyError,
  toRowApplyError,
  type RowApplyError,
} from './import-apply.errors.js';
import { OPEN_ORDER_ISSUES } from './open-workshop-order-import.types.js';
import { siblingIssue } from './open-workshop-order-import.whole-order.js';

export type OrderRow = Prisma.ImportJobRowGetPayload<{
  select: {
    row_no: true;
    external_id: true;
    action: true;
    normalized_json: true;
  };
}>;

/** Below the 15 seconds of the row transaction, with room for what the runner writes after the lines. */
const WRITE_BUDGET_MS = 10_000;
/** Lock not available, transaction expired. */
const TIMEOUT_CODES = new Set(['55P03', 'P2028']);
/** Serialization failure and deadlock, as Prisma or the database names them. */
const CONFLICT_CODES = new Set([
  'P2034',
  '40001',
  '40P01',
  'TransactionWriteConflict',
]);
const MAX_CAUSE_DEPTH = 8;

/** One line cannot be written. Without an error of its own it was refused before. */
export class LineFailure extends Error {
  constructor(
    readonly row: OrderRow,
    readonly cause: unknown,
  ) {
    super('Order line cannot be written');
  }
}

const writeTimeout = () =>
  new ImportRowDomainError(
    OPEN_ORDER_ISSUES.WRITE_TIMEOUT,
    'The lines of the order could not be written in time; import the file again',
  );

/** Ends an order that takes too long as refused rows. A timeout of the transaction would stop the whole job. */
export class WriteBudget {
  private readonly deadline = Date.now() + WRITE_BUDGET_MS;

  /** A user who saves the order holds its lock for an instant; more than 5 seconds are not waited for. */
  async limitLockWait(tx: Prisma.TransactionClient): Promise<void> {
    await setGuardedPriceTxALockTimeout(tx);
  }

  check(): void {
    if (Date.now() > this.deadline) throw writeTimeout();
  }
}

/** An error of Prisma or of its adapter. A raw query keeps the database error in `meta`, not in `cause`. */
type DatabaseErrorShape = {
  code?: string;
  originalCode?: string;
  kind?: string;
  meta?: { driverAdapterError?: unknown };
};

/** The database code when the order took too long, or kept colliding with other writes until the last attempt. */
function outOfTimeCode(
  error: unknown,
  isLastAttempt: boolean,
): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
    const { code, originalCode, kind, meta } = current as DatabaseErrorShape;
    const names = [originalCode, code, kind].filter(
      (name) => name !== undefined,
    );
    const timeout = names.find((name) => TIMEOUT_CODES.has(name));
    if (timeout) return timeout;
    const conflict = names.find((name) => CONFLICT_CODES.has(name));
    if (conflict) return isLastAttempt ? conflict : undefined;
    current = meta?.driverAdapterError ?? readErrorCause(current);
  }
  return undefined;
}

/**
 * The refusal of all rows of an order. A failed line gives its error to its own row and is named by the others; a
 * reason that concerns the order is on every row. Contention stays as it is while the runner can try again; after the
 * last attempt it refuses the order too, so one order never holds up the job.
 */
export function refuseOrder(
  error: unknown,
  triggerRowNo: number,
  rows: OrderRow[],
  isLastAttempt: boolean,
): unknown {
  const blocker = error instanceof LineFailure ? error.row : null;
  const thrown = error instanceof LineFailure ? error.cause : error;
  const causeCode = outOfTimeCode(thrown, isLastAttempt);
  const cause = causeCode
    ? writeTimeout()
    : coerceWriteRowToDomainError(thrown);
  if (cause !== null && !isRowLevelApplyError(cause)) return cause;
  const errorOf = (rowNo: number): RowApplyError =>
    blocker && blocker.row_no !== rowNo
      ? siblingIssue(blocker)
      : toRowApplyError(cause);
  return new ImportRowGroupError(
    errorOf(triggerRowNo),
    rows
      .filter((row) => row.row_no !== triggerRowNo)
      .map((row) => ({ rowNo: row.row_no, error: errorOf(row.row_no) })),
    causeCode,
  );
}
