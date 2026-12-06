import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { Client, Pool } from 'pg';

/** Matches an INSERT whose target table is the audit log, schema-qualified or not. */
const AUDIT_LOG_INSERT =
  /^\s*INSERT\s+INTO\s+(?:"?[A-Za-z0-9_$]+"?\s*\.\s*)?"?audit_logs"?\s/i;

function statementSql(call: unknown[]): string {
  const target = call[0];
  if (typeof target === 'string') {
    return target;
  }
  const text = (target as { text?: unknown } | undefined)?.text;
  return typeof text === 'string' ? text : '';
}

/** One SQL statement and the pg `Client` (connection) that sent it. */
export type CapturedStatement = { sql: string; connection: unknown };

/** Set while a measured action runs; async work the action starts inherits it, other work does not. */
const measuredAction = new AsyncLocalStorage<true>();

type ConnectCallback = (...result: unknown[]) => void;
type Method = (this: unknown, ...call: unknown[]) => unknown;

/**
 * Replaces `prototype[name]` with `wrap(current)` and returns a function that puts the previous property
 * back. It wraps whatever is installed, a jest spy included, instead of going through `jest.spyOn`, which
 * hands back an existing spy and would make the wrapper call itself.
 */
function wrapPrototypeMethod(
  prototype: object,
  name: string,
  wrap: (current: Method) => Method,
): () => void {
  const ownDescriptor = Object.getOwnPropertyDescriptor(prototype, name);
  const current = (prototype as Record<string, Method>)[name];
  Object.defineProperty(prototype, name, {
    configurable: true,
    writable: true,
    value: wrap(current),
  });
  return () => {
    if (ownDescriptor) {
      Object.defineProperty(prototype, name, ownDescriptor);
    } else {
      delete (prototype as Record<string, unknown>)[name];
    }
  };
}

/**
 * Returns every SQL statement the pg driver sends on behalf of `action`, with the connection that sent it.
 * The wrapper is process-wide, but a statement only counts when it is sent from `action`'s async context,
 * so work that runs in the same Jest process at the same time (the app's `@Cron` jobs, outbox and consumer
 * loops, another suite's leftovers) never enters the result. An HTTP request that supertest starts inside
 * `action` belongs to it, because supertest opens the listening socket there. pg-pool hands a pooled
 * connection to its waiter from whichever context released it, so the callback is bound back to the
 * caller's context to keep a query that waited for a free connection attributed to its own request.
 */
export async function collectDbStatements(
  action: () => Promise<unknown>,
): Promise<CapturedStatement[]> {
  const captured: CapturedStatement[] = [];
  const restoreQuery = wrapPrototypeMethod(
    Client.prototype,
    'query',
    (query) =>
      function (this: unknown, ...call: unknown[]) {
        if (measuredAction.getStore()) {
          captured.push({ sql: statementSql(call), connection: this });
        }
        return query.apply(this, call);
      },
  );
  const restoreConnect = wrapPrototypeMethod(
    Pool.prototype,
    'connect',
    (connect) =>
      function (this: unknown, ...call: unknown[]) {
        const [callback] = call;
        return connect.apply(
          this,
          typeof callback === 'function'
            ? [AsyncResource.bind(callback as ConnectCallback)]
            : call,
        );
      },
  );
  try {
    await measuredAction.run(true, action);
    return captured;
  } finally {
    restoreConnect();
    restoreQuery();
  }
}

/**
 * Counts every SQL statement the pg driver sends for `action` (see `collectDbStatements`), including BEGIN
 * and COMMIT. Wrapping `Client.prototype.query` sees the same statements whether they come from the pool or
 * from an interactive transaction, so the count does not depend on Prisma internals. Throws when `action`
 * sent nothing, so a request started outside the measured context cannot pass a comparison as 0 === 0.
 */
export async function countDbStatements(
  action: () => Promise<unknown>,
): Promise<number> {
  const statements = await collectDbStatements(action);
  if (statements.length === 0) {
    throw new Error(
      'countDbStatements saw no SQL statement from the measured action. Start the request inside it.',
    );
  }
  return statements.length;
}

export type FailedAuditInsertRun<T> = {
  outcome: T;
  /** How many audit_logs INSERTs the action attempted; each one failed at the database. */
  failedAuditInserts: number;
};

/**
 * Runs `action` while every INSERT into the audit log table is replaced by a SQL statement the database
 * rejects, so an audit write fails the way a real INSERT error fails: the driver reports it, the enclosing
 * transaction aborts, and the business change rolls back.
 */
export async function runWithFailingAuditLogInserts<T>(
  action: () => Promise<T>,
): Promise<FailedAuditInsertRun<T>> {
  const clientPrototype = Client.prototype as unknown as {
    query: (...call: unknown[]) => unknown;
  };
  const originalQuery = clientPrototype.query;
  let failedAuditInserts = 0;

  clientPrototype.query = function (this: Client, ...call: unknown[]) {
    if (!AUDIT_LOG_INSERT.test(statementSql(call))) {
      return originalQuery.apply(this, call);
    }
    failedAuditInserts += 1;
    const [, ...rest] = call;
    return originalQuery.apply(this, [
      { text: 'SELECT force_audit_log_insert_failure()', values: [] },
      ...rest,
    ]);
  };

  try {
    return { outcome: await action(), failedAuditInserts };
  } finally {
    clientPrototype.query = originalQuery;
  }
}
