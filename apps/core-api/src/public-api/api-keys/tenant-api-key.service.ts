import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditLogAction } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import {
  PUBLIC_API_WRITE_SCOPE_PERMISSIONS,
  isPublicApiWriteScope,
  type PublicApiWriteScope,
} from '../public-api-scopes.js';
import type { PermissionId } from '../../permissions/permission-catalogue.js';
import {
  PermissionResolver,
  type EffectiveAccess,
} from '../../permissions/permission-resolver.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  TenantApiKeyCreatedResponseDto,
  TenantApiKeyListResponseDto,
  TenantApiKeyRequestPageResponseDto,
  TenantApiKeyResponseDto,
  type CreateTenantApiKeyDto,
  type RenewTenantApiKeyDto,
  type ListTenantApiKeyRequestsQueryDto,
  type TenantApiKeyStatus,
} from './dto/tenant-api-key.dto.js';
import { parseApiKeyExpiry } from './api-key-expiry.js';
import { resolveApiKeyPepper } from './api-key-pepper.js';
import {
  API_KEY_HASH_VERSION,
  buildApiKeyDisplayPrefix,
  createApiKeyCredentials,
  hashApiKeySecret,
} from './api-key-token.js';

export const TENANT_API_KEY_AUDIT_ENTITY_TYPE = 'TenantApiKey';
export const TENANT_API_KEY_AUDIT_SOURCE = 'tenant-api-keys';

const KEY_MANAGER_DENIED_MESSAGE =
  'Only tenant owners and admins can manage API keys.';

type TenantApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  replaced_by_key_id: string | null;
  created_by_user_id: string | null;
  created_by: { email: string; memberships: { is_active: boolean }[] } | null;
  revoked_by: { email: string } | null;
};

/** AUT-3522: the creator's membership is read for the caller's tenant only, to flag a locked creator. */
function creatorInclude(tenantId: string) {
  return {
    created_by: {
      select: {
        email: true,
        memberships: {
          where: { tenant_id: tenantId },
          select: { is_active: true },
        },
      },
    },
    revoked_by: { select: { email: true } },
  } as const;
}

/**
 * Tenant API key management for OWNER and ADMIN sessions (ADR-0026). Keys are listed, created and
 * revoked here. Nothing in this service ever returns or logs a stored digest.
 */
@Injectable()
export class TenantApiKeyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionResolver,
  ) {}

  async list(now: Date = new Date()): Promise<TenantApiKeyListResponseDto> {
    const { tenantId } = await this.assertKeyManager('api_key.read');

    const rows = await this.prisma.tenantApiKey.findMany({
      where: { tenant_id: tenantId },
      include: creatorInclude(tenantId),
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });

    return { data: rows.map((row) => toResponse(row, now)) };
  }

  /**
   * Request log of one key, read from the agent action log (ApiKeyRequestAuditService writes one row per
   * request, refused ones included). Newest first, scoped to the tenant and the key.
   */
  async listRequests(
    id: string,
    query: ListTenantApiKeyRequestsQueryDto,
  ): Promise<TenantApiKeyRequestPageResponseDto> {
    const { tenantId } = await this.assertKeyManager('api_key.read');
    const key = await this.prisma.tenantApiKey.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!key) {
      throw new NotFoundException('API key not found.');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where = {
      tenant_id: tenantId,
      actor_type: 'API_KEY' as const,
      api_key_id: id,
    };
    const [rows, total] = await Promise.all([
      this.prisma.agentActionLog.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.agentActionLog.count({ where }),
    ]);

    return {
      data: rows.map(toRequestEntry),
      total,
      page,
      pageSize,
    };
  }

  /** Returns the full token once. Only its keyed digest and display prefix are persisted. */
  async create(
    dto: CreateTenantApiKeyDto,
    now: Date = new Date(),
  ): Promise<TenantApiKeyCreatedResponseDto> {
    const { tenantId, actorUserId, access } =
      await this.assertKeyManager('api_key.create');
    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteScopesGrantable(
      tenantId,
      actorUserId,
      access,
      dto.scopes,
    );

    const pepper = requirePepper();
    const expiresAt = parseApiKeyExpiry(dto.expiresAt, now);
    const credentials = createApiKeyCredentials();
    const secretHash = await hashApiKeySecret(
      credentials.keyId,
      credentials.secret,
      pepper,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.tenantApiKey.create({
        data: {
          id: credentials.keyId,
          tenant_id: tenantId,
          name: dto.name.trim(),
          key_prefix: buildApiKeyDisplayPrefix(credentials.keyId),
          secret_hash: secretHash,
          hash_version: API_KEY_HASH_VERSION,
          scopes: [...dto.scopes],
          created_by_user_id: actorUserId,
          expires_at: expiresAt,
        },
        include: creatorInclude(tenantId),
      });

      await this.audit.recordTenantMutation(
        {
          entityType: TENANT_API_KEY_AUDIT_ENTITY_TYPE,
          entityId: row.id,
          action: AuditLogAction.CREATE,
          actorUserId,
          source: TENANT_API_KEY_AUDIT_SOURCE,
          after: auditSnapshot(row),
        },
        tx,
      );

      return row;
    });

    return { ...toResponse(created, now), token: credentials.token };
  }

  /**
   * Replaces an active key: a new key with the same name and scopes is issued, and the old key keeps
   * working for the grace period (it never lives longer than before). Both changes and the audit
   * entries commit together, scoped to the caller's tenant.
   */
  async renew(
    id: string,
    dto: RenewTenantApiKeyDto,
    now: Date = new Date(),
  ): Promise<TenantApiKeyCreatedResponseDto> {
    const { tenantId, actorUserId, access } =
      await this.assertKeyManager('api_key.create');
    if (!access.permissions.has('api_key.revoke')) {
      throw new ForbiddenException(KEY_MANAGER_DENIED_MESSAGE);
    }

    const existing = await this.prisma.tenantApiKey.findFirst({
      where: { id, tenant_id: tenantId },
      include: creatorInclude(tenantId),
    });
    if (!existing) {
      throw new NotFoundException('API key not found.');
    }
    if (statusOf(existing, now) !== 'ACTIVE' || existing.replaced_by_key_id) {
      throw new BadRequestException({
        code: 'API_KEY_NOT_RENEWABLE',
        message: 'Only active API keys can be renewed.',
      });
    }

    await assertHoldsEveryActiveSite(this.prisma, tenantId, actorUserId);
    await this.assertWriteScopesGrantable(
      tenantId,
      actorUserId,
      access,
      existing.scopes,
    );

    const pepper = requirePepper();
    const expiresAt = parseApiKeyExpiry(dto.expiresAt, now);
    const graceEnd = new Date(now.getTime() + dto.gracePeriodDays * DAY_MS);
    const oldExpiresAt =
      existing.expires_at && existing.expires_at < graceEnd
        ? existing.expires_at
        : graceEnd;
    const credentials = createApiKeyCredentials();
    const secretHash = await hashApiKeySecret(
      credentials.keyId,
      credentials.secret,
      pepper,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.tenantApiKey.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          revoked_at: null,
          replaced_by_key_id: null,
        },
        data: {
          expires_at: oldExpiresAt,
          replaced_by_key_id: credentials.keyId,
        },
      });
      if (updated.count !== 1) {
        throw new BadRequestException({
          code: 'API_KEY_NOT_RENEWABLE',
          message: 'Only active API keys can be renewed.',
        });
      }

      const row = await tx.tenantApiKey.create({
        data: {
          id: credentials.keyId,
          tenant_id: tenantId,
          name: existing.name,
          key_prefix: buildApiKeyDisplayPrefix(credentials.keyId),
          secret_hash: secretHash,
          hash_version: API_KEY_HASH_VERSION,
          scopes: [...existing.scopes],
          created_by_user_id: actorUserId,
          expires_at: expiresAt,
        },
        include: creatorInclude(tenantId),
      });

      await this.audit.recordTenantMutation(
        {
          entityType: TENANT_API_KEY_AUDIT_ENTITY_TYPE,
          entityId: id,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: TENANT_API_KEY_AUDIT_SOURCE,
          before: { expiresAt: existing.expires_at?.toISOString() ?? null },
          after: {
            expiresAt: oldExpiresAt.toISOString(),
            renewedByKeyId: row.id,
          },
          diff: {
            expiresAt: {
              before: existing.expires_at?.toISOString() ?? null,
              after: oldExpiresAt.toISOString(),
            },
          },
        },
        tx,
      );
      await this.audit.recordTenantMutation(
        {
          entityType: TENANT_API_KEY_AUDIT_ENTITY_TYPE,
          entityId: row.id,
          action: AuditLogAction.CREATE,
          actorUserId,
          source: TENANT_API_KEY_AUDIT_SOURCE,
          after: { ...auditSnapshot(row), renewsKeyId: id },
        },
        tx,
      );

      return row;
    });

    return { ...toResponse(created, now), token: credentials.token };
  }

  /** Idempotent. Revocation takes effect on the next request, because every request re-reads the key row. */
  async revoke(
    id: string,
    now: Date = new Date(),
  ): Promise<TenantApiKeyResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertKeyManager('api_key.revoke');

    const existing = await this.prisma.tenantApiKey.findFirst({
      where: { id, tenant_id: tenantId },
      include: creatorInclude(tenantId),
    });
    if (!existing) {
      throw new NotFoundException('API key not found.');
    }
    if (existing.revoked_at) {
      return toResponse(existing, now);
    }

    const current = await this.prisma.$transaction(async (tx) => {
      const result = await tx.tenantApiKey.updateMany({
        where: { id, tenant_id: tenantId, revoked_at: null },
        data: { revoked_at: now, revoked_by_user_id: actorUserId },
      });
      const row = await tx.tenantApiKey.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        include: creatorInclude(tenantId),
      });

      // A concurrent request revoked the key first. Return its state without a second audit entry.
      if (result.count === 1) {
        await this.audit.recordTenantMutation(
          {
            entityType: TENANT_API_KEY_AUDIT_ENTITY_TYPE,
            entityId: id,
            action: AuditLogAction.UPDATE,
            actorUserId,
            source: TENANT_API_KEY_AUDIT_SOURCE,
            before: { revokedAt: null },
            after: { revokedAt: now.toISOString() },
            diff: { revokedAt: { before: null, after: now.toISOString() } },
          },
          tx,
        );
      }

      return row;
    });

    return toResponse(current, now);
  }

  /**
   * ADR-0042 sections 3 and 7: a write scope needs the tenant flag, and the creator must hold every
   * permission of the scope (site permissions at every active site). Admin status does not bypass it.
   */
  private async assertWriteScopesGrantable(
    tenantId: string,
    actorUserId: string,
    access: EffectiveAccess,
    scopes: readonly string[],
  ): Promise<void> {
    const writeScopes = scopes.filter(isPublicApiWriteScope);
    if (writeScopes.length === 0) {
      return;
    }

    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { public_api_write_enabled: true },
    });
    if (!tenant?.public_api_write_enabled) {
      throw new ForbiddenException({
        code: 'PUBLIC_API_WRITE_DISABLED',
        message: 'Public API write access is not enabled for this tenant.',
      });
    }

    const [sites, memberships] = await Promise.all([
      this.prisma.site.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true },
      }),
      this.prisma.siteMembership.findMany({
        where: {
          tenant_id: tenantId,
          user_id: actorUserId,
          is_active: true,
          tenantMember: { is_active: true },
        },
        select: { site_id: true },
      }),
    ]);
    const memberSiteIds = new Set(memberships.map((m) => m.site_id));
    const holdsAtEverySite = sites.every((site) => memberSiteIds.has(site.id));

    for (const scope of writeScopes as PublicApiWriteScope[]) {
      const required = PUBLIC_API_WRITE_SCOPE_PERMISSIONS[scope];
      const holdsTenant = required.tenant.every((p) =>
        access.permissions.has(p),
      );
      const holdsSite =
        required.site.every((p) => access.permissions.has(p)) &&
        holdsAtEverySite;
      if (!holdsTenant || !holdsSite) {
        throw new ForbiddenException({
          code: 'API_KEY_SCOPE_EXCEEDS_CREATOR',
          message: `You cannot grant the ${scope} scope: it exceeds your own permissions.`,
        });
      }
    }
  }

  private async assertKeyManager(
    permission: Extract<PermissionId, `api_key.${string}`>,
  ): Promise<{
    tenantId: string;
    actorUserId: string;
    access: EffectiveAccess;
  }> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = user?.tenantId;
    const access = await this.permissions.resolveUser(user);
    if (!user || !tenantId || !access?.permissions.has(permission)) {
      throw new ForbiddenException(KEY_MANAGER_DENIED_MESSAGE);
    }

    const actor = await this.prisma.user.findFirst({
      where: { firebaseUid: user.userId, active_tenant_id: tenantId },
      select: { id: true },
    });
    if (!actor) {
      throw new ForbiddenException(KEY_MANAGER_DENIED_MESSAGE);
    }

    return { tenantId, actorUserId: actor.id, access };
  }
}

/**
 * Ensures the caller holds active site memberships for every active site of the tenant (S18).
 * Required before minting/renewing tenant-wide API keys or managing tenant-wide webhooks.
 */
export async function assertHoldsEveryActiveSite(
  prisma: Pick<PrismaService, 'site' | 'siteMembership'>,
  tenantId: string,
  actorUserId: string,
): Promise<void> {
  const [sites, memberships] = await Promise.all([
    prisma.site.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    }),
    prisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: actorUserId,
        is_active: true,
        tenantMember: { is_active: true },
      },
      select: { site_id: true },
    }),
  ]);
  const memberSiteIds = new Set(memberships.map((m) => m.site_id));
  if (!sites.every((site) => memberSiteIds.has(site.id))) {
    throw new ForbiddenException({
      code: 'ALL_SITES_ACCESS_REQUIRED',
      message: 'Active access to every site of the tenant is required.',
    });
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

function requirePepper(): Buffer {
  const pepper = resolveApiKeyPepper();
  if (!pepper) {
    throw new ServiceUnavailableException({
      code: 'API_KEYS_NOT_CONFIGURED',
      message: 'API keys are not configured for this environment.',
    });
  }
  return pepper;
}

function readSummaryField(summary: unknown, field: string): unknown {
  return summary && typeof summary === 'object'
    ? (summary as Record<string, unknown>)[field]
    : undefined;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toRequestEntry(row: {
  id: string;
  created_at: Date;
  status: string;
  input_summary_json: unknown;
  result_summary_json: unknown;
}) {
  const httpStatus = readSummaryField(row.result_summary_json, 'httpStatus');
  return {
    id: row.id,
    createdAt: row.created_at,
    method: stringOrNull(readSummaryField(row.input_summary_json, 'method')),
    route: stringOrNull(readSummaryField(row.input_summary_json, 'route')),
    scope: stringOrNull(readSummaryField(row.input_summary_json, 'scope')),
    httpStatus: typeof httpStatus === 'number' ? httpStatus : null,
    outcome: row.status,
    reason: stringOrNull(readSummaryField(row.result_summary_json, 'reason')),
  };
}

function statusOf(row: TenantApiKeyRow, now: Date): TenantApiKeyStatus {
  if (row.revoked_at) {
    return 'REVOKED';
  }
  if (row.expires_at && row.expires_at <= now) {
    return 'EXPIRED';
  }
  return 'ACTIVE';
}

function toResponse(row: TenantApiKeyRow, now: Date): TenantApiKeyResponseDto {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: row.scopes,
    status: statusOf(row, now),
    createdAt: row.created_at,
    createdByEmail: row.created_by?.email ?? null,
    createdByUserId: row.created_by_user_id,
    createdByDeactivated:
      row.created_by?.memberships.some((m) => !m.is_active) ?? false,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedByEmail: row.revoked_by?.email ?? null,
    replacedByKeyId: row.replaced_by_key_id,
  };
}

/** Audit payload. Lists only identifying and scope fields, never the digest or the token. */
function auditSnapshot(row: TenantApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: row.scopes,
    expiresAt: row.expires_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}
