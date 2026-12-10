import type { Logger } from '@nestjs/common';

/**
 * Global model (no tenant_id, listed in GLOBAL_MODELS): the tenant-isolation extension
 * passes it through without a tenant context, which does not exist during onModuleInit.
 * A tenant-scoped model would throw before any SQL is sent and make the warm-up a no-op.
 */
export const WARMUP_MODEL = 'Tenant';
const WARMUP_QUERY = { select: { id: true } } as const;

/** Connections opened up front so the first requests do not queue on connect. */
export const WARMUP_CONNECTIONS = 4;

/** Upper bound so a slow database never holds up startup (Cloud Run startup probe). */
export const WARMUP_TIMEOUT_MS = 5_000;

/** Minimal client surface the warm-up needs (keeps it testable without a database). */
export interface WarmupClient {
  tenant: WarmupDelegate;
  $transaction<T>(fn: (tx: WarmupTx) => Promise<T>): Promise<T>;
}

export interface WarmupTx {
  tenant: WarmupDelegate;
}

interface WarmupDelegate {
  findFirst(args: { select: { id: true } }): Promise<unknown>;
}

async function runWarmup(client: WarmupClient): Promise<void> {
  await Promise.all(
    Array.from({ length: WARMUP_CONNECTIONS }, () =>
      client.tenant.findFirst(WARMUP_QUERY),
    ),
  );
  await client.$transaction(async (tx) => {
    await tx.tenant.findFirst(WARMUP_QUERY);
  });
}

function timeoutAfter(ms: number): { promise: Promise<never>; clear: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${ms} ms`)),
      ms,
    );
    timer.unref?.();
  });
  return { promise, clear: () => clearTimeout(timer) };
}

/**
 * Warms the pool and the first interactive transaction path after connect (AUT-1268).
 * The first workshop order after a cold start spent most of its 5 s transaction budget on
 * connection setup and first-query initialisation; doing that here moves it out of the
 * user's request. Failures and timeouts are logged and never block startup.
 */
export async function warmUpPrisma(
  client: WarmupClient,
  logger: Pick<Logger, 'log' | 'warn'>,
  timeoutMs = WARMUP_TIMEOUT_MS,
): Promise<void> {
  const startedAt = Date.now();
  const timeout = timeoutAfter(timeoutMs);
  try {
    await Promise.race([runWarmup(client), timeout.promise]);
    logger.log(`Prisma warm-up finished in ${Date.now() - startedAt} ms.`);
  } catch (error) {
    logger.warn(
      `Prisma warm-up failed after ${Date.now() - startedAt} ms: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    timeout.clear();
  }
}
