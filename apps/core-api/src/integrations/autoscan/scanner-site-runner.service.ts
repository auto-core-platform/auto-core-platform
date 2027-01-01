import { Injectable } from '@nestjs/common';
import { isMembershipCurrentlyValid } from '../../auth/membership-validity.js';
import { runWithExplicitSite } from '../../common/services/explicit-site.storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  refuse,
  type ScannerOperationContext,
} from './scanner-request-resolver.service.js';
import type { ScannerPrincipal } from './scanner-principal.js';
import {
  MEMBER_ROLE_SELECT,
  primaryRoleOf,
} from '../../permissions/member-roles.js';

/** What the storage code maps to: the site and its optional warehouse root and receiving bin. */
export type ScannerSiteTarget = {
  siteId: string;
  warehouseLocationId: string | null;
  receivingBinId: string | null;
};

/**
 * Runs a scanner operation in the site its storage code maps to, as the linked user (ADR-0044 sections 2 and 3):
 * storage code, then installation mapping, then site, then the user's site membership, then `runWithExplicitSite`.
 * An empty or unknown code, or a site the linked user is not a member of, is a type-3 `ScannerError` and nothing
 * runs. There is no fallback to a session site, and the user's stored `active_site_id` is never read or written.
 */
@Injectable()
export class ScannerSiteRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async runInStorageSite<T>(
    principal: ScannerPrincipal,
    context: ScannerOperationContext,
    storageCode: string | undefined,
    fn: (target: ScannerSiteTarget) => Promise<T>,
  ): Promise<T> {
    const code = storageCode?.trim();
    if (!code) {
      throw refuse(principal, 'SCANNER_STORAGE_UNKNOWN');
    }
    if (!context.tenantUserId) {
      throw refuse(principal, 'SCANNER_USER_NOT_LINKED');
    }

    const mapping = await this.prisma.scannerStorageMapping.findFirst({
      where: {
        scanner_installation_id: context.installationRowId,
        storage_code: code,
      },
      select: {
        site_id: true,
        warehouse_location_id: true,
        receiving_bin_id: true,
      },
    });
    if (!mapping) {
      throw refuse(principal, 'SCANNER_STORAGE_UNKNOWN');
    }
    principal.log.siteId = mapping.site_id;

    const identity = await this.resolveSiteMember(
      context.tenantUserId,
      mapping.site_id,
    );
    if (!identity) {
      throw refuse(principal, 'SCANNER_SITE_NOT_ALLOWED');
    }

    const requestMeta = TenantContextStorage.getRequestMeta();
    return TenantContextStorage.run(() => {
      this.tenantContext.setAuthenticatedUser({
        userId: identity.firebaseUid,
        email: identity.email,
        tenantId: principal.tenantId,
        role: identity.role,
        servicePrincipal: {
          kind: 'scanner',
          integrationId: principal.integrationId,
        },
      });
      if (requestMeta) {
        TenantContextStorage.setRequestMeta(requestMeta);
      }
      return runWithExplicitSite(mapping.site_id, () =>
        fn({
          siteId: mapping.site_id,
          warehouseLocationId: mapping.warehouse_location_id,
          receivingBinId: mapping.receiving_bin_id,
        }),
      );
    });
  }

  /** The linked user when still an active tenant member with an active membership on an active site. */
  private async resolveSiteMember(userId: string, siteId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId },
      select: { firebaseUid: true, email: true },
    });
    if (!user?.firebaseUid) {
      return null;
    }
    const siteMembership = await this.prisma.siteMembership.findFirst({
      where: {
        user_id: userId,
        site_id: siteId,
        is_active: true,
        site: { is_active: true },
        tenantMember: { is_active: true },
      },
      select: {
        tenantMember: {
          select: { ...MEMBER_ROLE_SELECT, demo_access_expires_at: true },
        },
      },
    });
    const member = siteMembership?.tenantMember;
    if (!member || !isMembershipCurrentlyValid(member)) {
      return null;
    }
    return {
      firebaseUid: user.firebaseUid,
      email: user.email,
      role: primaryRoleOf(member) ?? '',
    };
  }
}
