import type { Logger } from '@nestjs/common';

/** Nil-UUID scope: exercises the query path but can never match tenant data. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const WARMUP_QUERY = {
  select: { id: true },
  where: { tenant_id: NIL_UUID, site_id: NIL_UUID },
} as const;

/** Connections opened up front so the first requests do not queue on connect. */
export const WARMUP_CONNECTIONS = 4;

/** Minimal client surface the warm-up needs (keeps it testable without a database). */
export interface WarmupClient {
  workshopHoliday: WarmupHolidayDelegate;
  $transaction<T>(fn: (tx: WarmupTx) => Promise<T>): Promise<T>;
}

export interface WarmupTx {
  workshopHoliday: WarmupHolidayDelegate;
}

interface WarmupHolidayDelegate {
  findFirst(args: {
    select: { id: true };
    where: { tenant_id: string; site_id: string };
  }): Promise<unknown>;
}

/**
 * Warms the pool and the first interactive transaction path after connect (AUT-1268).
 * The first workshop order after a cold start spent most of its 5 s transaction budget on
 * connection setup and first-query initialisation; doing that here moves it out of the
 * user's request. Failures are logged and never block startup.
 */
export async function warmUpPrisma(
  client: WarmupClient,
  logger: Pick<Logger, 'log' | 'warn'>,
): Promise<void> {
  const startedAt = Date.now();
  try {
    await Promise.all(
      Array.from({ length: WARMUP_CONNECTIONS }, () =>
        client.workshopHoliday.findFirst(WARMUP_QUERY),
      ),
    );
    await client.$transaction(async (tx) => {
      await tx.workshopHoliday.findFirst(WARMUP_QUERY);
    });
    logger.log(`Prisma warm-up finished in ${Date.now() - startedAt} ms.`);
  } catch (error) {
    logger.warn(
      `Prisma warm-up failed after ${Date.now() - startedAt} ms: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
