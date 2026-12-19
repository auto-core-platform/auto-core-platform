import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type AutosignConnection,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecretKek,
  secretEnvelopeContext,
} from '../../common/crypto/secret-envelope.js';
import { checkOutboundUrl } from '../../common/net/outbound-target-policy.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { CustomerCreateIdempotencyService } from '../../customer/customer-create-idempotency.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SignatureConnectionHealthService } from '../../signature/signature-connection-health.service.js';
import { recordSettingsAudit } from '../settings-audit.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type SignatureClient,
  type SignatureProviderPort,
} from '../../signature/signature-provider.port.js';
import type {
  AutosignClientListResponseDto,
  AutosignConnectionListResponseDto,
  AutosignConnectionResponseDto,
  AutosignConnectionTestResponseDto,
  AutosignTestStatus,
  CreateAutosignConnectionDto,
  UpdateAutosignConnectionDto,
} from './autosign-connection.dto.js';
import { resolveAutosignActorUserId } from './autosign-actor.js';

export const AUTOSIGN_CONNECTION_AUDIT_ENTITY_TYPE = 'AutosignConnection';
export const AUTOSIGN_CONNECTION_AUDIT_SOURCE = 'autosign-connections';
export const AUTOSIGN_CONNECTION_IDEMPOTENCY_SCOPE =
  'autosign.connections.create';
/** AAD prefix of the key envelope: `autosign-connection:<tenantId>:<connectionId>` (ADR-0049 §2). */
export const AUTOSIGN_ENVELOPE_PREFIX = 'autosign-connection';

const DENIED_MESSAGE = 'Only tenant owners and admins can manage autosign.';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConnectionRow = AutosignConnection & {
  legal_entity: { name: string };
  avv_confirmed_by_user: { email: string } | null;
};

const ROW_INCLUDE = {
  legal_entity: { select: { name: true } },
  avv_confirmed_by_user: { select: { email: true } },
} as const;

/** Failure class of a provider call, as the settings page shows it. */
function testStatusOf(error: unknown): AutosignTestStatus {
  return error instanceof SignatureProviderError &&
    error.type === 'UNAUTHORIZED'
    ? 'CREDENTIALS_INVALID'
    : 'UNREACHABLE';
}

function fieldError(code: string, message: string, field: string): never {
  throw new BadRequestException({ code, message, field });
}

function requireKek(): Buffer {
  const kek = resolveSecretKek();
  if (!kek) {
    throw new ServiceUnavailableException({
      code: 'AUTOSIGN_NOT_CONFIGURED',
      message: 'autosign is not configured for this environment.',
    });
  }
  return kek;
}

/** Root of the installation without query or fragment, so the stored value is what the client calls. */
export function normalizeAutosignBaseUrl(raw: string): string {
  const target = checkOutboundUrl(raw);
  if (!target.ok) {
    return fieldError(
      'AUTOSIGN_BASE_URL_NOT_ALLOWED',
      'The base URL must be a public HTTPS address on port 443.',
      'baseUrl',
    );
  }
  return `${target.url.origin}${target.url.pathname.replace(/\/+$/, '')}`;
}

function toResponse(row: ConnectionRow): AutosignConnectionResponseDto {
  const iso = (value: Date | null) => value?.toISOString() ?? null;
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity.name,
    siteIds: row.site_ids,
    baseUrl: row.base_url,
    apiUserId: row.api_user_id,
    apiKeyStored: row.api_key_envelope.length > 0,
    apiKeyChangedAt: iso(row.api_key_changed_at),
    enabled: row.enabled,
    enabledKinds: row.enabled_kinds,
    defaultClientIdBySite: clientMap(row.default_client_id_by_site),
    initiatorName: row.initiator_name,
    initiatorAddress: row.initiator_address,
    avvConfirmedAt: iso(row.avv_confirmed_at),
    avvConfirmedByEmail: row.avv_confirmed_by_user?.email ?? null,
    lastSyncAt: iso(row.last_sync_at),
    lastSyncOutcome: row.last_sync_outcome,
    pausedAt: iso(row.paused_at),
    pausedReason: row.paused_reason,
    retiredAt: iso(row.retired_at),
    createdAt: row.created_at.toISOString(),
  };
}

function clientMap(value: Prisma.JsonValue): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** Audit view of a row: never the key or its envelope, only the time it last changed. */
function auditSnapshot(row: ConnectionRow) {
  return {
    legal_entity_id: row.legal_entity_id,
    site_ids: row.site_ids,
    base_url: row.base_url,
    api_user_id: row.api_user_id,
    api_key_changed_at: row.api_key_changed_at?.toISOString() ?? null,
    enabled: row.enabled,
    enabled_kinds: row.enabled_kinds,
    default_client_id_by_site: clientMap(row.default_client_id_by_site),
    initiator_name: row.initiator_name,
    initiator_address: row.initiator_address,
    avv_confirmed_at: row.avv_confirmed_at?.toISOString() ?? null,
    avv_confirmed_by_user_id: row.avv_confirmed_by_user_id,
    retired_at: row.retired_at?.toISOString() ?? null,
  };
}

/**
 * Tenant-side setup of autosign installations (ADR-0049 §2, §8.1): one connection per legal entity. The API key is
 * write-only: it is envelope-encrypted on the way in and only decrypted for the provider call.
 */
@Injectable()
export class AutosignConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly idempotency: CustomerCreateIdempotencyService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly health: SignatureConnectionHealthService,
  ) {}

  async list(): Promise<AutosignConnectionListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.autosignConnection.findMany({
      where: { tenant_id: tenantId },
      include: ROW_INCLUDE,
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });
    return { data: rows.map(toResponse) };
  }

  create(
    dto: CreateAutosignConnectionDto,
    idempotencyKey?: string,
  ): Promise<AutosignConnectionResponseDto> {
    return this.idempotency.run(
      idempotencyKey,
      dto,
      async () => toResponse(await this.createRow(dto)),
      (created) => created.id,
      async (id) => toResponse(await this.find(await this.tenantId(), id)),
      AUTOSIGN_CONNECTION_IDEMPOTENCY_SCOPE,
    );
  }

  async update(
    id: string,
    dto: UpdateAutosignConnectionDto,
  ): Promise<AutosignConnectionResponseDto> {
    const tenantId = await this.tenantId();
    const actorUserId = await this.actorUserId(tenantId);
    const kek = dto.apiKey === undefined ? undefined : requireKek();
    const existing = await this.find(tenantId, id);
    if (existing.retired_at) {
      throw new ConflictException({
        code: 'AUTOSIGN_CONNECTION_RETIRED',
        message: 'A retired connection cannot be changed.',
      });
    }
    const now = new Date();
    const data = await this.updateData(existing, dto, kek, actorUserId, now);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.autosignConnection.update({
        where: { tenant_id_id: { tenant_id: tenantId, id } },
        data,
        include: ROW_INCLUDE,
      });
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: auditSnapshot(existing),
        after: auditSnapshot(updated),
      });
      return updated;
    });
    // A new key may be what the paused connection was waiting for: probe it at once (ADR-0049 §5.5).
    if (dto.apiKey !== undefined && row.paused_at) {
      await this.health.probe(row, new Date(), actorUserId);
      return toResponse(await this.find(tenantId, id));
    }
    return toResponse(row);
  }

  async test(id: string): Promise<AutosignConnectionTestResponseDto> {
    const tenantId = await this.tenantId();
    const row = await this.findUsable(tenantId, id);
    const checkedAt = new Date().toISOString();
    const apiKey = readApiKey(tenantId, row);
    let result: AutosignConnectionTestResponseDto;
    try {
      const clients = await this.fetchClients(row, apiKey);
      result = { status: 'CONNECTED', checkedAt, clients };
    } catch (error) {
      result = { status: testStatusOf(error), checkedAt, clients: [] };
    }
    await this.resumeIfPaused(row, result.status === 'CONNECTED');
    return result;
  }

  async clients(id: string): Promise<AutosignClientListResponseDto> {
    const tenantId = await this.tenantId();
    const row = await this.findUsable(tenantId, id);
    const apiKey = readApiKey(tenantId, row);
    try {
      return { data: await this.fetchClients(row, apiKey) };
    } catch (error) {
      const status = testStatusOf(error);
      throw new ServiceUnavailableException({
        code:
          status === 'CREDENTIALS_INVALID'
            ? 'AUTOSIGN_CREDENTIALS_INVALID'
            : 'AUTOSIGN_UNREACHABLE',
        message: 'autosign could not list the tablets.',
      });
    }
  }

  /** "Verbindung testen" is the health probe too: a paused connection resumes on a good answer, else backs off. */
  private async resumeIfPaused(
    row: AutosignConnection,
    reachable: boolean,
  ): Promise<void> {
    if (!row.paused_at) return;
    const now = new Date();
    const actorUserId = await this.actorUserId(row.tenant_id);
    await (reachable
      ? this.health.resume(row, now, actorUserId)
      : this.health.recordProbeFailure(row, now));
  }

  private async createRow(
    dto: CreateAutosignConnectionDto,
  ): Promise<ConnectionRow> {
    const tenantId = await this.tenantId();
    const actorUserId = await this.actorUserId(tenantId);
    const kek = requireKek();
    const baseUrl = normalizeAutosignBaseUrl(dto.baseUrl);
    const siteIds = dto.siteIds ?? [];
    await this.assertEntity(tenantId, dto.legalEntityId);
    await this.assertSites(tenantId, siteIds);
    const clientIds = await this.validClientMap(
      tenantId,
      dto.defaultClientIdBySite ?? {},
      siteIds,
    );

    const id = randomUUID();
    const now = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const open = await tx.autosignConnection.findMany({
          where: {
            tenant_id: tenantId,
            legal_entity_id: dto.legalEntityId,
            retired_at: null,
          },
          include: ROW_INCLUDE,
        });
        if (open.some((row) => row.id !== dto.replacesConnectionId)) {
          throw new ConflictException({
            code: 'AUTOSIGN_CONNECTION_EXISTS',
            message:
              'This legal entity already has a connection. Replace it or retire it first.',
          });
        }
        if (dto.replacesConnectionId && open.length === 0) {
          throw new NotFoundException('autosign connection not found.');
        }
        for (const old of open) {
          const retired = await tx.autosignConnection.update({
            where: { tenant_id_id: { tenant_id: tenantId, id: old.id } },
            data: { enabled: false, retired_at: now },
            include: ROW_INCLUDE,
          });
          await this.recordAudit(
            tx,
            old.id,
            actorUserId,
            AuditLogAction.UPDATE,
            {
              before: auditSnapshot(old),
              after: auditSnapshot(retired),
            },
          );
        }
        const created = await tx.autosignConnection.create({
          data: {
            id,
            tenant_id: tenantId,
            legal_entity_id: dto.legalEntityId,
            site_ids: siteIds,
            base_url: baseUrl,
            api_user_id: dto.apiUserId,
            api_key_envelope: encryptSecretEnvelope(
              dto.apiKey,
              secretEnvelopeContext(AUTOSIGN_ENVELOPE_PREFIX, tenantId, id),
              kek,
            ),
            api_key_changed_at: now,
            enabled_kinds: dto.enabledKinds ?? [],
            default_client_id_by_site: clientIds,
            initiator_name: dto.initiatorName ?? null,
            initiator_address: dto.initiatorAddress ?? null,
            created_by_user_id: actorUserId,
          },
          include: ROW_INCLUDE,
        });
        await this.recordAudit(tx, id, actorUserId, AuditLogAction.CREATE, {
          after: auditSnapshot(created),
        });
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'AUTOSIGN_CONNECTION_EXISTS',
          message: 'This legal entity already has an active connection.',
        });
      }
      throw error;
    }
  }

  private async updateData(
    existing: ConnectionRow,
    dto: UpdateAutosignConnectionDto,
    kek: Buffer | undefined,
    actorUserId: string,
    now: Date,
  ): Promise<Prisma.AutosignConnectionUpdateInput> {
    return {
      ...(await this.siteData(existing, dto)),
      ...plainData(dto),
      ...keyData(existing, dto, kek, now),
      ...statusData(existing, dto, actorUserId, now),
    };
  }

  private async siteData(
    existing: ConnectionRow,
    dto: UpdateAutosignConnectionDto,
  ): Promise<Prisma.AutosignConnectionUpdateInput> {
    const data: Prisma.AutosignConnectionUpdateInput = {};
    const tenantId = existing.tenant_id;
    if (dto.siteIds !== undefined) {
      await this.assertSites(tenantId, dto.siteIds);
      data.site_ids = dto.siteIds;
    }
    if (dto.siteIds !== undefined || dto.defaultClientIdBySite !== undefined) {
      data.default_client_id_by_site = await this.validClientMap(
        tenantId,
        dto.defaultClientIdBySite ??
          clientMap(existing.default_client_id_by_site),
        dto.siteIds ?? existing.site_ids,
      );
    }
    return data;
  }

  private async fetchClients(
    row: AutosignConnection,
    apiKey: string,
  ): Promise<SignatureClient[]> {
    return this.provider.listClients({
      baseUrl: row.base_url,
      userId: row.api_user_id,
      apiKey,
    });
  }

  private async assertEntity(tenantId: string, id: string): Promise<void> {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!entity) {
      fieldError(
        'AUTOSIGN_LEGAL_ENTITY_UNKNOWN',
        'The legal entity does not exist.',
        'legalEntityId',
      );
    }
  }

  private async assertSites(
    tenantId: string,
    siteIds: string[],
  ): Promise<void> {
    if (siteIds.length === 0) {
      return;
    }
    const found = await this.prisma.site.count({
      where: { tenant_id: tenantId, id: { in: siteIds } },
    });
    if (found !== siteIds.length) {
      fieldError(
        'AUTOSIGN_SITE_UNKNOWN',
        'One or more sites do not exist.',
        'siteIds',
      );
    }
  }

  /** Default tablet per site: keys are sites of the tenant (inside the restriction), values tablet UUIDs. */
  private async validClientMap(
    tenantId: string,
    map: Record<string, string>,
    restriction: string[],
  ): Promise<Record<string, string>> {
    const entries = Object.entries(map);
    const invalid = entries.some(
      ([siteId, clientId]) =>
        !UUID_PATTERN.test(siteId) ||
        typeof clientId !== 'string' ||
        !UUID_PATTERN.test(clientId) ||
        (restriction.length > 0 && !restriction.includes(siteId)),
    );
    if (invalid) {
      fieldError(
        'AUTOSIGN_DEFAULT_CLIENT_INVALID',
        'The default tablet map needs a site id and a tablet id per entry.',
        'defaultClientIdBySite',
      );
    }
    await this.assertSites(
      tenantId,
      entries.map(([siteId]) => siteId),
    );
    return Object.fromEntries(entries.map(([s, c]) => [s, c.toLowerCase()]));
  }

  private async findUsable(
    tenantId: string,
    id: string,
  ): Promise<ConnectionRow> {
    const row = await this.find(tenantId, id);
    if (row.retired_at) {
      throw new ConflictException({
        code: 'AUTOSIGN_CONNECTION_RETIRED',
        message: 'A retired connection cannot be used.',
      });
    }
    return row;
  }

  private async find(tenantId: string, id: string): Promise<ConnectionRow> {
    const row = await this.prisma.autosignConnection.findFirst({
      where: { id, tenant_id: tenantId },
      include: ROW_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('autosign connection not found.');
    }
    return row;
  }

  private tenantId(): Promise<string> {
    return this.tenantContext.getTenantId();
  }

  private actorUserId(tenantId: string): Promise<string> {
    return resolveAutosignActorUserId(
      this.prisma,
      this.tenantContext,
      tenantId,
      DENIED_MESSAGE,
    );
  }

  private recordAudit(
    tx: Parameters<AuditService['recordTenantMutation']>[1],
    entityId: string,
    actorUserId: string,
    action: AuditLogAction,
    payload: { before?: object; after?: object },
  ) {
    return recordSettingsAudit(
      this.audit,
      tx,
      {
        entityType: AUTOSIGN_CONNECTION_AUDIT_ENTITY_TYPE,
        source: AUTOSIGN_CONNECTION_AUDIT_SOURCE,
      },
      { entityId, actorUserId, action, ...payload },
    );
  }
}

function plainData(
  dto: UpdateAutosignConnectionDto,
): Prisma.AutosignConnectionUpdateInput {
  const data: Prisma.AutosignConnectionUpdateInput = {};
  if (dto.enabledKinds !== undefined) {
    data.enabled_kinds = dto.enabledKinds;
  }
  if (dto.initiatorName !== undefined) {
    data.initiator_name = dto.initiatorName || null;
  }
  if (dto.initiatorAddress !== undefined) {
    data.initiator_address = dto.initiatorAddress || null;
  }
  return data;
}

function keyData(
  existing: ConnectionRow,
  dto: UpdateAutosignConnectionDto,
  kek: Buffer | undefined,
  now: Date,
): Prisma.AutosignConnectionUpdateInput {
  if (dto.apiKey === undefined || !kek) {
    return {};
  }
  return {
    api_key_envelope: encryptSecretEnvelope(
      dto.apiKey,
      secretEnvelopeContext(
        AUTOSIGN_ENVELOPE_PREFIX,
        existing.tenant_id,
        existing.id,
      ),
      kek,
    ),
    api_key_changed_at: now,
  };
}

function statusData(
  existing: ConnectionRow,
  dto: UpdateAutosignConnectionDto,
  actorUserId: string,
  now: Date,
): Prisma.AutosignConnectionUpdateInput {
  const avvConfirmed = dto.confirmAvv || existing.avv_confirmed_at !== null;
  if (dto.enabled === true && !avvConfirmed) {
    throw new UnprocessableEntityException({
      code: 'AUTOSIGN_AVV_REQUIRED',
      message: 'Confirm the AVV with AUTOSCAN before enabling the connection.',
    });
  }
  const data: Prisma.AutosignConnectionUpdateInput = {};
  if (dto.confirmAvv) {
    data.avv_confirmed_at = now;
    data.avv_confirmed_by_user = { connect: { id: actorUserId } };
  }
  if (dto.retire) {
    data.enabled = false;
    data.retired_at = now;
  } else if (dto.enabled !== undefined) {
    data.enabled = dto.enabled;
  }
  return data;
}

/** Decrypts outside the network try-block: a missing KEK or broken envelope is a configuration fault, not "unreachable". */
function readApiKey(tenantId: string, row: AutosignConnection): string {
  return decryptSecretEnvelope(
    row.api_key_envelope,
    secretEnvelopeContext(AUTOSIGN_ENVELOPE_PREFIX, tenantId, row.id),
    requireKek(),
  );
}
