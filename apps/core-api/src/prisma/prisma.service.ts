import {
  Inject,
  Injectable,
  OnModuleInit,
  OnApplicationShutdown,
  Logger,
} from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { warmUpPrisma } from './prisma-warmup.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import {
  createDashboardRealtimeExtension,
  runWithDeferredDashboardRealtimeEmits,
} from './prisma-dashboard-realtime.extension.js';
import { createAuditExtension } from './prisma-audit.extension.js';
import { createTenantIsolationExtension } from './tenant-isolation.extension.js';
import {
  createVehicleMediaPurgeExtension,
  createVehicleMediaPurgeTransactionExtension,
} from '../vehicle-stock/vehicle-media/vehicle-media-purge.extension.js';
import {
  getSharedRuntimePool,
  releaseSharedRuntimePool,
} from './shared-pg-pool.js';
import { waitForRunningCronJobs } from '../scheduler/cron-job-advisory-lock.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';

type PrismaTransactionCall = (first: unknown, ...args: unknown[]) => unknown;
type PrismaTransactionCallback = (
  txClient: Prisma.TransactionClient,
) => unknown;

const MISSING = Symbol('missing');

const SERVICE_PROPERTIES = new Set<PropertyKey>([
  'client',
  'logger',
  'pool',
  'onModuleInit',
  'onApplicationShutdown',
  'connectWithRetry',
]);

/** Runs interactive transaction callbacks with their client on the audit snapshot context. */
function createTransactionRunner(client: PrismaClient): PrismaTransactionCall {
  const runTransaction = (
    Reflect.get(client, '$transaction', client) as PrismaTransactionCall
  ).bind(client);

  return (first, ...rest) => {
    if (typeof first !== 'function') {
      if (Array.isArray(first)) {
        return runWithDeferredDashboardRealtimeEmits(() =>
          PrismaTransactionContext.runInBatch(
            () => runTransaction(first, ...rest) as Promise<unknown>,
          ),
        );
      }
      return runTransaction(first, ...rest);
    }
    const callback = first as PrismaTransactionCallback;
    return runWithDeferredDashboardRealtimeEmits(
      () =>
        runTransaction(
          async (txClient: Prisma.TransactionClient) =>
            await PrismaTransactionContext.run(
              txClient,
              async () => await callback(txClient),
            ),
          ...rest,
        ) as Promise<unknown>,
    );
  };
}

/** Inside a dry-run rollback transaction every read and write stays on that client. */
function createDryRunTransactionCall(
  tx: Prisma.TransactionClient,
): PrismaTransactionCall {
  return (first, ...rest) => {
    if (typeof first === 'function') {
      const callback = first as PrismaTransactionCallback;
      return runWithDeferredDashboardRealtimeEmits(() =>
        Promise.resolve().then(() => callback(tx)),
      );
    }
    if (Array.isArray(first)) {
      return runWithDeferredDashboardRealtimeEmits(() => Promise.all(first));
    }
    const txObj = tx as Record<string, unknown>;
    if (typeof txObj.$transaction === 'function') {
      return (txObj.$transaction as PrismaTransactionCall)(first, ...rest);
    }
    return first;
  };
}

function bindTransactionProperty(
  txObj: Record<PropertyKey, unknown>,
  value: unknown,
): unknown {
  return typeof value === 'function'
    ? (value as (...args: unknown[]) => unknown).bind(txObj)
    : value;
}

/** Returns MISSING when the dry-run client has no such property, so the outer client applies. */
function getDryRunProperty(
  tx: Prisma.TransactionClient,
  property: PropertyKey,
): unknown {
  if (property === '$transaction') {
    return createDryRunTransactionCall(tx);
  }
  const txObj = tx as Record<PropertyKey, unknown>;
  const value = Reflect.get(txObj, property, txObj);
  return value === undefined ? MISSING : bindTransactionProperty(txObj, value);
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(PrismaService.name);
  public readonly pool: Pool;
  public readonly client: PrismaClient;

  constructor(
    @Inject(DashboardRealtimeService)
    dashboardRealtime: Pick<DashboardRealtimeService, 'emitEntityUpdated'>,
  ) {
    const pool = getSharedRuntimePool();
    const adapter = new PrismaPg(pool);

    super({
      adapter,
      log: ['info', 'warn', 'error'],
      // AUT-2819: these columns are only returned where a query selects them.
      omit: {
        customer: {
          erasure_requested_at: true,
          erasure_requested_by_user_id: true,
          erasure_response_due_at: true,
          erasure_response_completed_at: true,
          // AUT-4447: old values are only returned to the history and the Art. 15 export.
          field_history: true,
          // AUT-4526: only read where the platform flag was checked.
          counter_collective_billing: true,
          // AUT-4905: many answers spread whole customer rows; readers of the numbers reveal them.
          phone_kind: true,
          phone_note: true,
          further_phones: true,
          further_phone_digits: true,
        },
        // AUT-4283: no new access through answers that spread whole order rows (MCP, nested history).
        workshopOrder: {
          custom_fields: true,
          vehicle_owner_change_count: true,
        },
        vehicle: { owner_change_count: true },
      },
    });

    this.pool = pool;
    this.client = this.$extends(createTenantIsolationExtension())
      .$extends(createVehicleMediaPurgeExtension())
      .$extends(createDashboardRealtimeExtension(dashboardRealtime))
      .$extends(createAuditExtension())
      .$extends(
        createVehicleMediaPurgeTransactionExtension(),
      ) as unknown as PrismaClient;

    const serviceProxy = new Proxy(this, {
      get(target, property, receiver) {
        if (SERVICE_PROPERTIES.has(property)) {
          return Reflect.get(target, property, receiver);
        }

        const tx = DryRunStorage.getTransactionClient();
        if (tx) {
          const fromTransaction = getDryRunProperty(tx, property);
          if (fromTransaction !== MISSING) {
            return fromTransaction;
          }
        }

        if (property === '$transaction') {
          return createTransactionRunner(target.client);
        }

        return Reflect.get(target.client, property, target.client) as unknown;
      },
    });

    return serviceProxy;
  }

  async onModuleInit() {
    if (
      process.env.SKIP_PRISMA_CONNECT === 'true' ||
      process.env.SKIP_PRISMA_CONNECT === '1'
    ) {
      this.logger.warn(
        'Skipping Prisma database connection (SKIP_PRISMA_CONNECT set).',
      );
      return;
    }

    await this.connectWithRetry();
    await warmUpPrisma(this.client, this.logger);
  }

  /** Not `onModuleDestroy`: Nest runs that one while requests are still being answered (AUT-4950). */
  async onApplicationShutdown() {
    await waitForRunningCronJobs();
    await this.client.$disconnect();
    await releaseSharedRuntimePool();
  }

  private async connectWithRetry(retries = 5, delay = 2000) {
    for (let i = 0; i < retries; i++) {
      try {
        await this.client.$connect();
        this.logger.log('Successfully connected to the database via Adapter.');
        return;
      } catch (error) {
        this.logger.error(
          `Failed to connect to database (Attempt ${i + 1}/${retries}). Retrying in ${delay / 1000}s...`,
          error,
        );
        if (i === retries - 1) {
          this.logger.error('All connection attempts failed. Exiting...');
          throw error;
        }
        await new Promise((res) => setTimeout(res, delay));
      }
    }
  }
}
