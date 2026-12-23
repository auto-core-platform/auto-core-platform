import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import { AuditService } from '../../../audit/audit.service.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import type { PermissionId } from '../../../permissions/permission-catalogue.js';
import { PermissionResolver } from '../../../permissions/permission-resolver.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { resolveApiKeyPepper } from '../../../public-api/api-keys/api-key-pepper.js';
import {
  createScannerCredentials,
  hashScannerCredentials,
} from '../scanner-credentials.js';
import type {
  CreateScannerInstallationDto,
  CreateScannerIntegrationDto,
  CreateScannerStorageMappingDto,
  CreateScannerUserLinkDto,
  ListScannerRequestsQueryDto,
  ScannerIntegrationListResponseDto,
  ScannerIntegrationResponseDto,
  ScannerIntegrationWithSecretsResponseDto,
  ScannerOptionsResponseDto,
  ScannerRequestLogPageResponseDto,
  UpdateScannerIntegrationDto,
} from './scanner-integration.dto.js';
import {
  INTEGRATION_INCLUDE,
  toIntegrationResponse,
  toRequestLogEntry,
  type IntegrationRow,
} from './scanner-integration.mapper.js';

export const SCANNER_INTEGRATION_AUDIT_ENTITY_TYPE = 'ScannerIntegration';
export const SCANNER_INTEGRATION_AUDIT_SOURCE = 'scanner-integrations';

const MANAGER_DENIED_MESSAGE =
  'Only tenant owners and admins can manage scanner integrations.';
const DEFAULT_PAGE_SIZE = 25;

type Actor = { tenantId: string; actorUserId: string };

/**
 * Admin management of autoscan integrations (ADR-0044 section 11): create, rotate, revoke, module flags,
 * installations with storage mappings, user links and the request log. Secrets are returned by create and
 * rotate only; nothing here ever returns or logs a stored digest.
 */
@Injectable()
export class ScannerIntegrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionResolver,
  ) {}

  async list(): Promise<ScannerIntegrationListResponseDto> {
    const { tenantId } = await this.assertManager('api_key.read');
    const rows = await this.prisma.scannerIntegration.findMany({
      where: { tenant_id: tenantId },
      include: INTEGRATION_INCLUDE,
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });
    return {
      data: await Promise.all(rows.map((row) => this.present(tenantId, row))),
    };
  }

  async options(): Promise<ScannerOptionsResponseDto> {
    const { tenantId } = await this.assertManager('api_key.read');
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const [locations, users] = await Promise.all([
      this.prisma.storageLocation.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: sites.map((site) => site.id) },
          deletedAt: null,
          type: { in: ['warehouse', 'bin'] },
        },
        select: { id: true, site_id: true, code: true, name: true, type: true },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.user.findMany({
        where: {
          memberships: { some: { tenant_id: tenantId, is_active: true } },
        },
        select: { id: true, email: true },
        orderBy: [{ email: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return {
      sites,
      locations: locations.map((location) => ({
        id: location.id,
        siteId: location.site_id,
        code: location.code,
        name: location.name,
        type: location.type as 'warehouse' | 'bin',
      })),
      users,
    };
  }

  async create(
    dto: CreateScannerIntegrationDto,
  ): Promise<ScannerIntegrationWithSecretsResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    const pepper = this.requirePepper();
    const credentials = createScannerCredentials(tenantId);
    const id = randomUUID();
    const digests = await hashScannerCredentials(id, credentials, pepper);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.scannerIntegration.create({
        data: {
          id,
          tenant_id: tenantId,
          name: dto.name.trim(),
          basic_username: credentials.basicUsername,
          access_key_hash: digests.accessKeyHash,
          token_hash: digests.tokenHash,
          hash_version: digests.hashVersion,
        },
        include: INTEGRATION_INCLUDE,
      });
      await this.record(tx, id, actorUserId, AuditLogAction.CREATE, {
        after: { id, name: created.name, enabledModules: [] },
      });
      return created;
    });

    return {
      ...(await this.present(tenantId, row)),
      secrets: {
        basicUsername: credentials.basicUsername,
        accessKey: credentials.accessKey,
        authenticationToken: credentials.authenticationToken,
      },
    };
  }

  async update(
    id: string,
    dto: UpdateScannerIntegrationDto,
  ): Promise<ScannerIntegrationResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    const existing = await this.findIntegration(tenantId, id);
    const data: Prisma.ScannerIntegrationUpdateInput = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.enabledModules !== undefined
        ? { enabled_modules: dto.enabledModules }
        : {}),
      ...(dto.anonymousReads !== undefined
        ? { anonymous_reads: dto.anonymousReads }
        : {}),
    };

    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.scannerIntegration.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data,
        include: INTEGRATION_INCLUDE,
      });
      await this.record(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: auditConfig(existing),
        after: auditConfig(updated),
      });
      return updated;
    });
    return this.present(tenantId, row);
  }

  /** New access key and token. The old pair stops working at once, because every request re-reads the digests. */
  async rotate(
    id: string,
    now: Date = new Date(),
  ): Promise<ScannerIntegrationWithSecretsResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.create');
    const existing = await this.findIntegration(tenantId, id);
    if (existing.revoked_at) {
      throw integrationRevoked();
    }
    const pepper = this.requirePepper();
    const credentials = createScannerCredentials(tenantId);
    const digests = await hashScannerCredentials(id, credentials, pepper);

    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.scannerIntegration.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data: {
          basic_username: credentials.basicUsername,
          access_key_hash: digests.accessKeyHash,
          token_hash: digests.tokenHash,
          hash_version: digests.hashVersion,
          rotated_at: now,
        },
        include: INTEGRATION_INCLUDE,
      });
      await this.record(tx, id, actorUserId, AuditLogAction.UPDATE, {
        after: { rotatedAt: now.toISOString() },
      });
      return updated;
    });

    return {
      ...(await this.present(tenantId, row)),
      secrets: {
        basicUsername: credentials.basicUsername,
        accessKey: credentials.accessKey,
        authenticationToken: credentials.authenticationToken,
      },
    };
  }

  /** Idempotent. */
  async revoke(
    id: string,
    now: Date = new Date(),
  ): Promise<ScannerIntegrationResponseDto> {
    const { tenantId, actorUserId } =
      await this.assertManager('api_key.revoke');
    const existing = await this.findIntegration(tenantId, id);
    if (existing.revoked_at) {
      return this.present(tenantId, existing);
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.scannerIntegration.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data: { revoked_at: now },
        include: INTEGRATION_INCLUDE,
      });
      await this.record(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: { revokedAt: null },
        after: { revokedAt: now.toISOString() },
      });
      return updated;
    });
    return this.present(tenantId, row);
  }

  async addInstallation(
    id: string,
    dto: CreateScannerInstallationDto,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findActiveIntegration(actor.tenantId, id);
    await this.guardUnique(() =>
      this.prisma.scannerInstallation.create({
        data: {
          tenant_id: actor.tenantId,
          integration_id: id,
          installation_id: dto.installationId,
          name: dto.name?.trim() ?? null,
        },
      }),
    );
    return this.touched(actor, id, { addedInstallation: dto.installationId });
  }

  async removeInstallation(
    id: string,
    installationRowId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findIntegration(actor.tenantId, id);
    const where = {
      id: installationRowId,
      tenant_id: actor.tenantId,
      integration_id: id,
    };
    await this.deleteUnused(
      this.prisma.scannerInstallation.deleteMany({
        where: { ...where, request_logs: { none: {} }, writes: { none: {} } },
      }),
      () => this.prisma.scannerInstallation.findFirst({ where }),
    );
    return this.touched(actor, id, { removedInstallation: installationRowId });
  }

  async addMapping(
    id: string,
    installationRowId: string,
    dto: CreateScannerStorageMappingDto,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findActiveIntegration(actor.tenantId, id);
    const installation = await this.prisma.scannerInstallation.findFirst({
      where: {
        id: installationRowId,
        tenant_id: actor.tenantId,
        integration_id: id,
      },
      select: { id: true },
    });
    if (!installation) {
      throw new NotFoundException('Scanner installation not found.');
    }
    await this.assertMappingTargets(actor.tenantId, dto);
    await this.guardUnique(() =>
      this.prisma.scannerStorageMapping.create({
        data: {
          tenant_id: actor.tenantId,
          scanner_installation_id: installationRowId,
          storage_code: dto.storageCode,
          site_id: dto.siteId,
          warehouse_location_id: dto.warehouseLocationId ?? null,
          receiving_bin_id: dto.receivingBinId ?? null,
        },
      }),
    );
    return this.touched(actor, id, { addedMapping: dto.storageCode });
  }

  async removeMapping(
    id: string,
    mappingId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findIntegration(actor.tenantId, id);
    await this.deleteScoped(
      this.prisma.scannerStorageMapping.deleteMany({
        where: {
          id: mappingId,
          tenant_id: actor.tenantId,
          installation: { integration_id: id },
        },
      }),
    );
    return this.touched(actor, id, { removedMapping: mappingId });
  }

  async addUserLink(
    id: string,
    dto: CreateScannerUserLinkDto,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findActiveIntegration(actor.tenantId, id);
    const user = await this.prisma.user.findFirst({
      where: {
        id: dto.userId,
        memberships: {
          some: { tenant_id: actor.tenantId, is_active: true },
        },
      },
      select: { id: true },
    });
    if (!user) {
      throw new UnprocessableEntityException({
        code: 'SCANNER_USER_INVALID',
        message: 'The user is not an active member of this tenant.',
      });
    }
    await this.guardUnique(() =>
      this.prisma.scannerUserLink.create({
        data: {
          tenant_id: actor.tenantId,
          integration_id: id,
          scanner_user_id: dto.scannerUserId,
          user_id: dto.userId,
        },
      }),
    );
    return this.touched(actor, id, { addedUserLink: dto.scannerUserId });
  }

  async removeUserLink(
    id: string,
    linkId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.create');
    await this.findIntegration(actor.tenantId, id);
    const where = {
      id: linkId,
      tenant_id: actor.tenantId,
      integration_id: id,
    };
    await this.deleteUnused(
      this.prisma.scannerUserLink.deleteMany({
        where: { ...where, request_logs: { none: {} } },
      }),
      () => this.prisma.scannerUserLink.findFirst({ where }),
    );
    return this.touched(actor, id, { removedUserLink: linkId });
  }

  /** Blocks or unblocks one device. Idempotent: only a change is written and audited. */
  async setInstallationBlocked(
    id: string,
    installationRowId: string,
    blocked: boolean,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.revoke');
    const integration = await this.findIntegration(actor.tenantId, id);
    const entry = integration.installations.find(
      (row) => row.id === installationRowId,
    );
    return this.setBlocked(actor, integration, entry, blocked, {
      audit: { installationId: entry?.installation_id },
      write: (tx) =>
        tx.scannerInstallation.updateMany({
          where: {
            id: installationRowId,
            tenant_id: actor.tenantId,
            integration_id: id,
          },
          data: { is_active: !blocked },
        }),
    });
  }

  /** Blocks or unblocks one autoscan user. Idempotent like `setInstallationBlocked`. */
  async setUserLinkBlocked(
    id: string,
    linkId: string,
    blocked: boolean,
  ): Promise<ScannerIntegrationResponseDto> {
    const actor = await this.assertManager('api_key.revoke');
    const integration = await this.findIntegration(actor.tenantId, id);
    const entry = integration.user_links.find((row) => row.id === linkId);
    return this.setBlocked(actor, integration, entry, blocked, {
      audit: { scannerUserId: entry?.scanner_user_id },
      write: (tx) =>
        tx.scannerUserLink.updateMany({
          where: {
            id: linkId,
            tenant_id: actor.tenantId,
            integration_id: id,
          },
          data: { is_active: !blocked },
        }),
    });
  }

  async listRequests(
    id: string,
    query: ListScannerRequestsQueryDto,
  ): Promise<ScannerRequestLogPageResponseDto> {
    const { tenantId } = await this.assertManager('api_key.read');
    await this.findIntegration(tenantId, id);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where = { tenant_id: tenantId, integration_id: id };
    const [rows, total] = await Promise.all([
      this.prisma.scannerRequestLog.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.scannerRequestLog.count({ where }),
    ]);
    return { data: rows.map(toRequestLogEntry), total, page, pageSize };
  }

  /** Warehouse root and receiving bin must belong to the mapped site (ADR-0044 section 3). */
  private async assertMappingTargets(
    tenantId: string,
    dto: CreateScannerStorageMappingDto,
  ): Promise<void> {
    const site = await this.prisma.site.findFirst({
      where: { id: dto.siteId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!site) {
      throw mappingInvalid('The site does not exist.');
    }
    const checks = [
      { id: dto.warehouseLocationId, type: 'warehouse' as const },
      { id: dto.receivingBinId, type: 'bin' as const },
    ];
    for (const check of checks) {
      if (!check.id) continue;
      const location = await this.prisma.storageLocation.findFirst({
        where: {
          id: check.id,
          tenant_id: tenantId,
          site_id: dto.siteId,
          type: check.type,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!location) {
        throw mappingInvalid(
          `The ${check.type} location does not belong to the mapped site.`,
        );
      }
    }
  }

  private async setBlocked(
    actor: Actor,
    integration: IntegrationRow,
    entry: { is_active: boolean } | undefined,
    blocked: boolean,
    change: {
      audit: Record<string, string | undefined>;
      write: (tx: Prisma.TransactionClient) => Promise<unknown>;
    },
  ): Promise<ScannerIntegrationResponseDto> {
    if (!entry) {
      throw new NotFoundException('Scanner entry not found.');
    }
    if (entry.is_active !== blocked) {
      return this.present(actor.tenantId, integration);
    }
    await this.prisma.$transaction(async (tx) => {
      await change.write(tx);
      await this.record(
        tx,
        integration.id,
        actor.actorUserId,
        AuditLogAction.UPDATE,
        {
          before: { ...change.audit, blocked: !blocked },
          after: { ...change.audit, blocked },
        },
      );
    });
    const row = await this.findIntegration(actor.tenantId, integration.id);
    return this.present(actor.tenantId, row);
  }

  /** The response with `used` per entry: one indexed lookup each, an integration has few of them. */
  private async present(
    tenantId: string,
    row: IntegrationRow,
  ): Promise<ScannerIntegrationResponseDto> {
    const select = { id: true } as const;
    const installations = row.installations.map(async ({ id }) => {
      const where = { tenant_id: tenantId, scanner_installation_id: id };
      const hit =
        (await this.prisma.scannerRequestLog.findFirst({ where, select })) ??
        (await this.prisma.scannerWrite.findFirst({ where, select }));
      return hit ? id : null;
    });
    const links = row.user_links.map(async ({ id }) => {
      const hit = await this.prisma.scannerRequestLog.findFirst({
        where: { tenant_id: tenantId, user_link_id: id },
        select,
      });
      return hit ? id : null;
    });
    const used = await Promise.all([...installations, ...links]);
    return toIntegrationResponse(
      row,
      new Set(used.filter((id): id is string => id !== null)),
    );
  }

  private async touched(
    actor: Actor,
    id: string,
    after: Record<string, string>,
  ): Promise<ScannerIntegrationResponseDto> {
    await this.record(
      this.prisma,
      id,
      actor.actorUserId,
      AuditLogAction.UPDATE,
      {
        after,
      },
    );
    const row = await this.findIntegration(actor.tenantId, id);
    return this.present(actor.tenantId, row);
  }

  private record(
    client: Pick<PrismaService, 'auditLog'>,
    entityId: string,
    actorUserId: string,
    action: AuditLogAction,
    payload: { before?: unknown; after?: unknown },
  ): Promise<void> {
    return this.audit.recordTenantMutation(
      {
        entityType: SCANNER_INTEGRATION_AUDIT_ENTITY_TYPE,
        entityId,
        action,
        actorUserId,
        source: SCANNER_INTEGRATION_AUDIT_SOURCE,
        ...payload,
      },
      client,
    );
  }

  private async findIntegration(tenantId: string, id: string) {
    const row = await this.prisma.scannerIntegration.findFirst({
      where: { id, tenant_id: tenantId },
      include: INTEGRATION_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Scanner integration not found.');
    }
    return row;
  }

  private async findActiveIntegration(tenantId: string, id: string) {
    const row = await this.findIntegration(tenantId, id);
    if (row.revoked_at) {
      throw integrationRevoked();
    }
    return row;
  }

  private async deleteScoped(
    result: Prisma.PrismaPromise<Prisma.BatchPayload>,
  ): Promise<void> {
    if ((await result).count === 0) {
      throw new NotFoundException('Scanner entry not found.');
    }
  }

  /** Never-used entries only: a used one is blocked instead, so the request log stays complete. */
  private async deleteUnused(
    result: Prisma.PrismaPromise<Prisma.BatchPayload>,
    find: () => Promise<unknown>,
  ): Promise<void> {
    if ((await result).count > 0) return;
    if (await find()) {
      throw new UnprocessableEntityException({
        code: 'SCANNER_ENTRY_IN_USE',
        message: 'The entry was used. Block it instead of removing it.',
      });
    }
    throw new NotFoundException('Scanner entry not found.');
  }

  private async guardUnique(write: () => Promise<unknown>): Promise<void> {
    try {
      await write();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'SCANNER_ALREADY_EXISTS',
          message: 'This scanner entry already exists.',
        });
      }
      throw error;
    }
  }

  private requirePepper(): Buffer {
    const pepper = resolveApiKeyPepper();
    if (!pepper) {
      throw new ServiceUnavailableException({
        code: 'API_KEYS_NOT_CONFIGURED',
        message: 'API keys are not configured for this environment.',
      });
    }
    return pepper;
  }

  private async assertManager(
    permission: Extract<PermissionId, `api_key.${string}`>,
  ): Promise<Actor> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = user?.tenantId;
    const access = await this.permissions.resolveUser(user);
    if (!user || !tenantId || !access?.permissions.has(permission)) {
      throw new ForbiddenException(MANAGER_DENIED_MESSAGE);
    }
    const actor = await this.prisma.user.findFirst({
      where: { firebaseUid: user.userId, active_tenant_id: tenantId },
      select: { id: true },
    });
    if (!actor) {
      throw new ForbiddenException(MANAGER_DENIED_MESSAGE);
    }
    return { tenantId, actorUserId: actor.id };
  }
}

function integrationRevoked(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'SCANNER_INTEGRATION_REVOKED',
    message: 'The scanner integration is revoked.',
  });
}

function mappingInvalid(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'SCANNER_MAPPING_LOCATION_INVALID',
    message,
  });
}

/** Audit payload: configuration only, never digests. */
function auditConfig(row: {
  name: string;
  enabled_modules: string[];
  anonymous_reads: boolean;
}) {
  return {
    name: row.name,
    enabledModules: row.enabled_modules,
    anonymousReads: row.anonymous_reads,
  };
}
