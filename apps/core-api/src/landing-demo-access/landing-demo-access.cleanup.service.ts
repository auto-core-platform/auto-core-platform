import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TenantMemberRole } from '@prisma/client';
import { getFirebaseAdminAuth } from '../auth/firebase-admin.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { syncActivatedMemberShadow } from '../permissions/shadow-roles.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class LandingDemoAccessCleanupService {
  private readonly logger = new Logger(LandingDemoAccessCleanupService.name);

  constructor(private readonly systemPrisma: SystemPrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, {
    name: 'landing-demo-access-cleanup',
  })
  async deactivateExpiredDemoMemberships(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      'landing-demo-access-cleanup',
      async () => {
        await this.deactivateExpiredDemoMembershipsWork();
      },
      this.logger,
    );
  }

  private async deactivateExpiredDemoMembershipsWork(): Promise<void> {
    const now = new Date();
    const expired = await this.systemPrisma.tenantMember.findMany({
      where: {
        role: TenantMemberRole.DEMO,
        is_active: true,
        demo_access_expires_at: { lte: now },
      },
      include: {
        user: { select: { id: true, firebaseUid: true } },
      },
      take: 200,
    });

    if (expired.length === 0) {
      return;
    }

    for (const membership of expired) {
      await this.systemPrisma.$transaction(async (tx) => {
        await acquireTenantAuthorizationLock(tx, membership.tenant_id);
        await tx.tenantMember.update({
          where: { id: membership.id },
          data: { is_active: false },
        });
        await advanceScopeEpoch(tx, {
          kind: 'member',
          tenantId: membership.tenant_id,
          userId: membership.user.id,
        });
        await syncActivatedMemberShadow(
          tx,
          membership.tenant_id,
          membership.user.id,
        );
      });

      const remainingActiveMemberships =
        await this.systemPrisma.tenantMember.count({
          where: {
            user_id: membership.user.id,
            is_active: true,
          },
        });

      const uid = membership.user.firebaseUid;
      if (uid && remainingActiveMemberships === 0) {
        await this.systemPrisma.$transaction(async (tx) => {
          await advanceScopeEpoch(tx, {
            kind: 'allMembershipsForUser',
            userId: membership.user.id,
          });
        });
        await this.disableFirebaseUserAndMark(uid, membership.id);
      }
    }

    await this.systemPrisma.publicRateLimitCounter.deleteMany({
      where: { expires_at: { lte: now } },
    });

    this.logger.log(`Deactivated ${expired.length} expired demo memberships.`);
  }

  private async disableFirebaseUserAndMark(
    uid: string,
    membershipId: string,
  ): Promise<void> {
    try {
      await getFirebaseAdminAuth().updateUser(uid, { disabled: true });
    } catch (error) {
      this.logger.warn(
        `Could not disable Firebase user ${uid} after demo expiry: ${describeError(error)}`,
      );
      return;
    }
    try {
      await this.systemPrisma.tenantMember.update({
        where: { id: membershipId },
        data: { demo_cleanup_disabled_at: new Date() },
      });
    } catch (error) {
      this.logger.warn(
        `Could not mark demo membership ${membershipId} as cleanup-disabled: ${describeError(error)}`,
      );
    }
  }
}
