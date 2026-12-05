import {
  Injectable,
  Logger,
  type LoggerService,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import {
  getSharedRuntimePool,
  releaseSharedRuntimePool,
} from './shared-pg-pool.js';
import {
  createSystemPrismaTransactionClient,
  type AssertSystemPrismaOmitsTenantModels,
  type SystemPrismaClient,
  type SystemPrismaTransactionClient,
} from './system-prisma.types.js';
import { withCronJobLock } from '../scheduler/cron-job-advisory-lock.js';
import {
  retainCronJobLockPool,
  releaseCronJobLockPool,
} from '../scheduler/cron-job-lock-pool.js';

/**
 * Unextended Prisma client for global identity and three documented exceptions.
 *
 * Allowed callers:
 * - AuthSessionService — User
 * - TenantMemberService — User, TenantMember, and auditLog.create inside the membership transaction
 * - PlatformAdminService — Tenant, FinanceSettings, InspectionTemplate, InspectionTemplateItem, VehicleEquipmentOption (new-tenant bootstrap only)
 * - MechanicSchedulerService — LaborEntry (nightly cross-tenant close only)
 * - HrAttendanceSchedulerService — AttendanceEvent (nightly close only)
 * - ApiKeyLookupService — TenantApiKey (findUnique by key id, before tenant context exists; ADR-0026)
 * - PublicEstimateApprovalLookup — WorkshopEstimateApprovalToken (findFirst by token hash, before tenant context exists; ADR-0025 §7)
 * - PublicOnlineBookingLookup — WorkshopOnlineBookingSettings (findFirst by public slug, before tenant context exists; ADR-0041 §3)
 * - LandingDemoAccessService — landing demo requests, grants, rate limits, demo user site membership (AUT-547)
 *
 * Tenant-scoped models (Customer, Vehicle, WorkshopOrder, …) are omitted from
 * the type and undefined at runtime. Use PrismaService so isolation applies.
 * See docs/internal/05-Runbooks/system-prisma-allowlist.md.
 */
@Injectable()
export class SystemPrismaService
  implements OnModuleInit, OnModuleDestroy, SystemPrismaClient
{
  private readonly logger = new Logger(SystemPrismaService.name);
  private readonly pool: Pool;
  private readonly prisma: PrismaClient;

  constructor() {
    const pool = getSharedRuntimePool();
    const adapter = new PrismaPg(pool);

    this.prisma = new PrismaClient({
      adapter,
      log: ['info', 'warn', 'error'],
    });

    this.pool = pool;
  }

  get tenant(): PrismaClient['tenant'] {
    return this.prisma.tenant;
  }

  get user(): PrismaClient['user'] {
    return this.prisma.user;
  }

  get tenantMember(): PrismaClient['tenantMember'] {
    return this.prisma.tenantMember;
  }

  get platformAdmin(): PrismaClient['platformAdmin'] {
    return this.prisma.platformAdmin;
  }

  get laborEntry(): PrismaClient['laborEntry'] {
    return this.prisma.laborEntry;
  }

  get financeSettings(): PrismaClient['financeSettings'] {
    return this.prisma.financeSettings;
  }

  get inspectionTemplate(): PrismaClient['inspectionTemplate'] {
    return this.prisma.inspectionTemplate;
  }

  get inspectionTemplateItem(): PrismaClient['inspectionTemplateItem'] {
    return this.prisma.inspectionTemplateItem;
  }

  get vehicleEquipmentOption(): PrismaClient['vehicleEquipmentOption'] {
    return this.prisma.vehicleEquipmentOption;
  }

  get attendanceEvent(): PrismaClient['attendanceEvent'] {
    return this.prisma.attendanceEvent;
  }

  get agentPolicyRule(): PrismaClient['agentPolicyRule'] {
    return this.prisma.agentPolicyRule;
  }

  get tenantApiKey(): PrismaClient['tenantApiKey'] {
    return this.prisma.tenantApiKey;
  }

  get workshopEstimateApprovalToken(): PrismaClient['workshopEstimateApprovalToken'] {
    return this.prisma.workshopEstimateApprovalToken;
  }

  get workshopOnlineBookingSettings(): PrismaClient['workshopOnlineBookingSettings'] {
    return this.prisma.workshopOnlineBookingSettings;
  }

  get landingDemoAccessRequest(): PrismaClient['landingDemoAccessRequest'] {
    return this.prisma.landingDemoAccessRequest;
  }

  get landingDemoSignInGrant(): PrismaClient['landingDemoSignInGrant'] {
    return this.prisma.landingDemoSignInGrant;
  }

  get publicRateLimitCounter(): PrismaClient['publicRateLimitCounter'] {
    return this.prisma.publicRateLimitCounter;
  }

  get site(): PrismaClient['site'] {
    return this.prisma.site;
  }

  get siteMembership(): PrismaClient['siteMembership'] {
    return this.prisma.siteMembership;
  }

  get notificationOutbox(): PrismaClient['notificationOutbox'] {
    return this.prisma.notificationOutbox;
  }

  get customerConsentUnsubscribeToken(): PrismaClient['customerConsentUnsubscribeToken'] {
    return this.prisma.customerConsentUnsubscribeToken;
  }

  get scheduledJobRun(): PrismaClient['scheduledJobRun'] {
    return this.prisma.scheduledJobRun;
  }

  $transaction<Result>(
    fn: (transaction: SystemPrismaTransactionClient) => Promise<Result>,
    options?: Parameters<SystemPrismaClient['$transaction']>[1],
  ): Promise<Result> {
    return this.prisma.$transaction((transaction) => {
      return fn(createSystemPrismaTransactionClient(transaction));
    }, options);
  }

  /**
   * Cluster-wide dedup for in-process @Cron handlers (AUT-611). Pins one
   * dedicated lock-pool connection for the whole sweep so session advisory
   * locks are not dropped while cron work uses the shared runtime pool.
   */
  async withCronJobLock(
    jobName: string,
    fn: () => Promise<void>,
    logger?: Pick<LoggerService, 'log' | 'warn'>,
  ): Promise<boolean> {
    return withCronJobLock(jobName, fn, logger);
  }

  async onModuleInit() {
    retainCronJobLockPool(this.logger);
    if (
      process.env.SKIP_PRISMA_CONNECT === 'true' ||
      process.env.SKIP_PRISMA_CONNECT === '1'
    ) {
      this.logger.warn(
        'Skipping system Prisma database connection (SKIP_PRISMA_CONNECT set).',
      );
      return;
    }

    await this.connectWithRetry();
  }

  async onModuleDestroy() {
    await this.prisma.$disconnect();
    await releaseSharedRuntimePool();
    await releaseCronJobLockPool();
  }

  private async connectWithRetry(retries = 5, delay = 2000) {
    for (let attempt = 0; attempt < retries; attempt += 1) {
      try {
        await this.prisma.$connect();
        this.logger.log('Successfully connected to the database via Adapter.');
        return;
      } catch (error) {
        this.logger.error(
          `Failed to connect to database (Attempt ${attempt + 1}/${retries}). Retrying in ${delay / 1000}s...`,
          error,
        );

        if (attempt === retries - 1) {
          this.logger.error('All connection attempts failed. Exiting...');
          throw error;
        }

        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
}

export const SYSTEM_PRISMA_OMITS_TENANT_MODELS =
  true satisfies AssertSystemPrismaOmitsTenantModels<SystemPrismaService>;
