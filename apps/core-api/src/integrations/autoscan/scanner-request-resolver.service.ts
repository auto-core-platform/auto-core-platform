import { Injectable } from '@nestjs/common';
import { isMembershipCurrentlyValid } from '../../auth/membership-validity.js';
import {
  SCANNER_OPERATION_TABLE,
  type ScannerOperation,
} from '../../permissions/operation-table.scanner.js';
import {
  accessOfMember,
  memberAccessSelect,
  type EffectiveAccess,
} from '../../permissions/permission-resolver.js';
import { isScannerOperationAllowed } from '../../permissions/scanner-permission.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ScannerError, type ScannerErrorCode } from './scanner-errors.js';
import type { ScannerPrincipal } from './scanner-principal.js';

export type ScannerOperationInput = {
  operation: ScannerOperation;
  /** autoscan `InstallationId` from the body. */
  installationId: string | undefined;
  /** autoscan `UserId` from the body. Optional in the contract. */
  userId: string | undefined;
};

export type ScannerOperationContext = {
  installationRowId: string;
  /** Null only for an anonymous read on an integration that enables `anonymous_reads`. */
  userLinkId: string | null;
  tenantUserId: string | null;
  /** The linked user's permissions, for operations whose permission depends on the document found. */
  access: EffectiveAccess | null;
};

/**
 * Resolves what the body asserts (`InstallationId`, `UserId`) against the matched integration and checks the
 * module flag and the linked user's permission (ADR-0044 section 2). Every refusal is a type-3 `ScannerError`
 * and is noted on the request-log context first. There is no fallback to a session user or site.
 */
@Injectable()
export class ScannerRequestResolver {
  constructor(private readonly prisma: PrismaService) {}

  async authorize(
    principal: ScannerPrincipal,
    input: ScannerOperationInput,
  ): Promise<ScannerOperationContext> {
    const entry = SCANNER_OPERATION_TABLE[input.operation];
    principal.log.operation = input.operation;

    if (!principal.enabledModules.includes(entry.module)) {
      throw refuse(principal, 'SCANNER_MODULE_DISABLED');
    }

    const installation = input.installationId
      ? await this.prisma.scannerInstallation.findFirst({
          where: {
            integration_id: principal.integrationId,
            installation_id: input.installationId,
          },
          select: { id: true, is_active: true },
        })
      : null;
    if (!installation) {
      throw refuse(principal, 'SCANNER_INSTALLATION_UNKNOWN');
    }
    principal.log.installationRowId = installation.id;
    if (!installation.is_active) {
      throw refuse(principal, 'SCANNER_INSTALLATION_BLOCKED');
    }

    const user = await this.resolveUser(principal, input.userId);
    if (!user) {
      if (entry.access === 'read' && principal.anonymousReads) {
        return {
          installationRowId: installation.id,
          userLinkId: null,
          tenantUserId: null,
          access: null,
        };
      }
      throw refuse(principal, 'SCANNER_USER_NOT_LINKED');
    }
    principal.log.userLinkId = user.linkId;

    if (!isScannerOperationAllowed(input.operation, user.access)) {
      throw refuse(principal, 'SCANNER_PERMISSION_DENIED');
    }
    return {
      installationRowId: installation.id,
      userLinkId: user.linkId,
      tenantUserId: user.userId,
      access: user.access,
    };
  }

  /**
   * The active link and the user's active tenant membership, or null when the user cannot act.
   * A blocked link refuses outright, so it cannot fall back to an anonymous read.
   */
  private async resolveUser(
    principal: ScannerPrincipal,
    scannerUserId?: string,
  ) {
    if (!scannerUserId) {
      return null;
    }
    const link = await this.prisma.scannerUserLink.findFirst({
      where: {
        integration_id: principal.integrationId,
        scanner_user_id: scannerUserId,
      },
      select: { id: true, user_id: true, is_active: true },
    });
    if (!link) {
      return null;
    }
    if (!link.is_active) {
      principal.log.userLinkId = link.id;
      throw refuse(principal, 'SCANNER_USER_BLOCKED');
    }
    const member = await this.prisma.tenantMember.findFirst({
      where: { user_id: link.user_id, is_active: true },
      select: {
        demo_access_expires_at: true,
        ...memberAccessSelect(principal.tenantId),
      },
    });
    if (!member || !isMembershipCurrentlyValid(member)) {
      return null;
    }
    return {
      linkId: link.id,
      userId: link.user_id,
      access: accessOfMember(member),
    };
  }
}

export function refuse(
  principal: ScannerPrincipal,
  code: ScannerErrorCode,
): ScannerError {
  principal.log.reason = code;
  return new ScannerError(code);
}
