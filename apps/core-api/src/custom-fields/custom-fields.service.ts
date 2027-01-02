import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CustomFieldEntity,
  CustomFieldType,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import {
  computeAuditDiff,
  normalizeAuditValue,
} from '../audit/audit-diff.util.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { assertArt9FieldSafety } from './art9-guard.js';
import {
  applyOptionChange,
  loadCustomFieldUsage,
  type OptionChange,
  type OptionReplacement,
} from './custom-field-options.js';
import { customFieldTable } from './custom-field-table.js';
import { optionLabelsEnData } from './custom-field-labels-en.js';
import { enforcePrintRules } from './custom-field-print.js';
import { displayUpdateData, searchableFor } from './custom-field-search.js';
import {
  CUSTOM_FIELDS_DISABLED_CODE,
  CUSTOM_FIELD_KEY_CONFLICT_CODE,
  CUSTOM_FIELD_KEY_RESERVED_CODE,
  CUSTOM_FIELD_LIMIT_EXCEEDED_CODE,
  CUSTOM_FIELD_NOT_FOUND_CODE,
  CUSTOM_FIELD_PURPOSE_REQUIRED_CODE,
  CUSTOM_FIELD_REORDER_INVALID_CODE,
  CUSTOM_FIELD_VERSION_CONFLICT_CODE,
  DEFAULT_CUSTOM_FIELD_RETENTION_CLASS,
  MAX_CUSTOM_FIELDS_PER_ENTITY,
  RESERVED_CUSTOM_FIELD_KEYS,
} from './custom-fields.constants.js';
import {
  deriveCustomFieldKey,
  filterVisibleCustomFieldValues,
  normalizeCustomFieldKey,
  validateAndMergeCustomFieldValues,
  validateSelectOptions,
  type CustomFieldDefinitionLike,
  type CustomFieldScalar,
} from './custom-fields.validation.js';
import type {
  CreateCustomFieldDefinitionDto,
  ReorderCustomFieldDefinitionsDto,
  UpdateCustomFieldDefinitionDto,
} from './dto/custom-field.dto.js';

function escapeCsvCell(value: string | boolean): string {
  const str = String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Marks fields created before their key was reserved; they need a replacement. */
function withReservedKeyMark<T extends { key: string }>(definition: T) {
  return {
    ...definition,
    reserved_key: RESERVED_CUSTOM_FIELD_KEYS.has(definition.key),
  };
}

function assertKeyNotReserved(key: string): void {
  if (RESERVED_CUSTOM_FIELD_KEYS.has(key)) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_KEY_RESERVED_CODE,
      message: `The custom field key "${key}" is reserved.`,
    });
  }
}

function versionConflict(): ConflictException {
  return new ConflictException({
    code: CUSTOM_FIELD_VERSION_CONFLICT_CODE,
    message: 'The custom field was changed in the meantime.',
  });
}

/** An empty English label is no label. */
function englishLabelData(labelEn: string | null | undefined) {
  return labelEn === undefined ? {} : { label_en: labelEn || null };
}

// One batch of converted SELECT values can write row by row (distinct JSON per record).
const CONVERSION_TRANSACTION = { maxWait: 5_000, timeout: 30_000 };
// Clearing the values of a whole fleet has to finish in one step.
const CLEARING_TRANSACTION = { maxWait: 5_000, timeout: 120_000 };

@Injectable()
export class CustomFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly auditService: AuditService,
  ) {}

  async isEnabledForTenant(tenantId: string): Promise<boolean> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { custom_fields_enabled: true },
    });
    return Boolean(tenant?.custom_fields_enabled);
  }

  async listDefinitions(entity?: CustomFieldEntity, includeArchived = false) {
    const tenantId = await this.tenantContext.getTenantId();
    const definitions = await this.prisma.customFieldDefinition.findMany({
      where: {
        tenant_id: tenantId,
        ...(entity ? { entity } : {}),
        ...(includeArchived ? {} : { archived: false }),
      },
      orderBy: [{ sort_order: 'asc' }, { createdAt: 'asc' }],
    });
    return definitions.map(withReservedKeyMark);
  }

  async createDefinition(dto: CreateCustomFieldDefinitionDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const purpose = dto.purpose?.trim();
    if (!purpose) {
      throw new UnprocessableEntityException({
        code: CUSTOM_FIELD_PURPOSE_REQUIRED_CODE,
        message: 'A purpose is required for custom fields.',
      });
    }

    const key = dto.key
      ? normalizeCustomFieldKey(dto.key)
      : await this.deriveFreeKey(tenantId, dto.entity, dto.label);
    assertKeyNotReserved(key);
    assertArt9FieldSafety(dto.label, key, dto.confirmNoArt9);
    if (dto.label_en) {
      assertArt9FieldSafety(dto.label_en, key, dto.confirmNoArt9);
    }
    const options = validateSelectOptions(dto.type, dto.options);

    const activeCount = await this.prisma.customFieldDefinition.count({
      where: {
        tenant_id: tenantId,
        entity: dto.entity,
        archived: false,
      },
    });
    if (activeCount >= MAX_CUSTOM_FIELDS_PER_ENTITY) {
      throw new UnprocessableEntityException({
        code: CUSTOM_FIELD_LIMIT_EXCEEDED_CODE,
        message: `Maximum of ${MAX_CUSTOM_FIELDS_PER_ENTITY} active custom fields per entity reached.`,
      });
    }

    const maxSort = await this.prisma.customFieldDefinition.aggregate({
      where: { tenant_id: tenantId, entity: dto.entity },
      _max: { sort_order: true },
    });

    const optionLabelsEn = optionLabelsEnData({
      type: dto.type,
      requested: dto.option_labels_en,
      submitted: options ?? undefined,
      previous: { options: null, retired_options: null },
      next: { options, retired_options: null },
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.customFieldDefinition.create({
          data: {
            tenant_id: tenantId,
            entity: dto.entity,
            key,
            label: dto.label.trim(),
            type: dto.type,
            options: options === null ? Prisma.JsonNull : options,
            purpose: dto.purpose.trim(),
            personal_data: dto.personal_data ?? true,
            retention_class:
              dto.retention_class?.trim() ||
              DEFAULT_CUSTOM_FIELD_RETENTION_CLASS,
            archived: false,
            searchable: searchableFor(dto.type, dto.searchable),
            show_as_column: dto.show_as_column ?? false,
            sort_order: (maxSort._max.sort_order ?? -1) + 1,
            print_on_invoice: dto.print_on_invoice ?? false,
            ...englishLabelData(dto.label_en),
            ...(optionLabelsEn !== undefined
              ? { option_labels_en: optionLabelsEn }
              : {}),
          },
        });
        await enforcePrintRules(
          tx,
          { tenantId, entity: dto.entity, key },
          null,
          created,
        );

        await this.auditService.recordTenantMutation(
          {
            entityType: 'CustomFieldDefinition',
            entityId: created.id,
            action: AuditLogAction.CREATE,
            actorUserId,
            after: created,
          },
          tx,
        );

        return withReservedKeyMark(created);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: CUSTOM_FIELD_KEY_CONFLICT_CODE,
          message: `A custom field with key "${key}" already exists for ${dto.entity}.`,
        });
      }
      throw error;
    }
  }

  /** Archived definitions keep their key, so they count as taken. */
  private async deriveFreeKey(
    tenantId: string,
    entity: CustomFieldEntity,
    label: string,
  ): Promise<string> {
    const existing = await this.prisma.customFieldDefinition.findMany({
      where: { tenant_id: tenantId, entity },
      select: { key: true },
    });
    return deriveCustomFieldKey(label, new Set(existing.map((row) => row.key)));
  }

  private async requireDefinition(id: string, tenantId: string) {
    const existing = await this.prisma.customFieldDefinition.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: CUSTOM_FIELD_NOT_FOUND_CODE,
        message: `Custom field definition ${id} not found.`,
      });
    }
    return existing;
  }

  async getUsage(id: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const definition = await this.requireDefinition(id, tenantId);
    const { entity, key } = definition;
    return loadCustomFieldUsage(
      this.prisma,
      { tenantId, entity, key },
      definition,
    );
  }

  /** Stored values follow the change of the SELECT options in the same transaction. */
  private async retireOptions(
    tx: Prisma.TransactionClient,
    existing: {
      tenant_id: string;
      entity: CustomFieldEntity;
      key: string;
      options: unknown;
      retired_options: unknown;
    },
    nextOptions: unknown,
    replacements: OptionReplacement[] = [],
  ): Promise<{
    data: {
      options?: string[];
      retired_options?: string[] | typeof Prisma.DbNull;
    };
    replaced: OptionChange['replaced'];
  }> {
    if (!Array.isArray(nextOptions)) {
      return { data: {}, replaced: [] };
    }
    // Stored values under a reserved key are system data: never convert them.
    if (RESERVED_CUSTOM_FIELD_KEYS.has(existing.key)) {
      return { data: { options: nextOptions as string[] }, replaced: [] };
    }
    const change = await applyOptionChange(
      tx,
      {
        tenantId: existing.tenant_id,
        entity: existing.entity,
        key: existing.key,
      },
      existing,
      nextOptions as string[],
      replacements,
    );
    return {
      data: {
        options: change.options,
        retired_options: change.retired ?? Prisma.DbNull,
      },
      replaced: change.replaced,
    };
  }

  async updateDefinition(id: string, dto: UpdateCustomFieldDefinitionDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const existing = await this.requireDefinition(id, tenantId);
    if (existing.version !== dto.version) throw versionConflict();

    if (dto.label !== undefined) {
      assertArt9FieldSafety(dto.label, existing.key, dto.confirmNoArt9);
    }
    if (dto.label_en && dto.label_en !== existing.label_en) {
      assertArt9FieldSafety(dto.label_en, existing.key, dto.confirmNoArt9);
    }

    const nextOptions =
      dto.options !== undefined
        ? validateSelectOptions(existing.type, dto.options)
        : existing.type === CustomFieldType.SELECT
          ? undefined
          : Prisma.JsonNull;

    if (dto.archived === false && existing.archived) {
      const activeCount = await this.prisma.customFieldDefinition.count({
        where: {
          tenant_id: tenantId,
          entity: existing.entity,
          archived: false,
        },
      });
      if (activeCount >= MAX_CUSTOM_FIELDS_PER_ENTITY) {
        throw new UnprocessableEntityException({
          code: CUSTOM_FIELD_LIMIT_EXCEEDED_CODE,
          message: `Maximum of ${MAX_CUSTOM_FIELDS_PER_ENTITY} active custom fields per entity reached.`,
        });
      }
    }

    return this.prisma.$transaction(
      async (tx) => {
        // First write: it locks the row, so a second change from the same version gets nothing.
        const claimed = await tx.customFieldDefinition.updateMany({
          where: { id: existing.id, tenant_id: tenantId, version: dto.version },
          data: { version: { increment: 1 } },
        });
        if (claimed.count === 0) throw versionConflict();

        const retired = await this.retireOptions(
          tx,
          existing,
          nextOptions,
          dto.option_replacements,
        );
        const optionLabelsEn = optionLabelsEnData({
          type: existing.type,
          requested: dto.option_labels_en,
          submitted: Array.isArray(nextOptions) ? nextOptions : undefined,
          converted: dto.option_replacements?.map((r) => r.from),
          previous: existing,
          next: { ...existing, ...retired.data },
        });
        const updated = await tx.customFieldDefinition.update({
          where: { id: existing.id },
          data: {
            ...(dto.label !== undefined ? { label: dto.label.trim() } : {}),
            ...(nextOptions !== undefined
              ? {
                  options: nextOptions === null ? Prisma.JsonNull : nextOptions,
                }
              : {}),
            ...(dto.purpose !== undefined
              ? { purpose: dto.purpose.trim() }
              : {}),
            ...(dto.personal_data !== undefined
              ? { personal_data: dto.personal_data }
              : {}),
            ...(dto.retention_class !== undefined
              ? {
                  retention_class:
                    dto.retention_class.trim() ||
                    DEFAULT_CUSTOM_FIELD_RETENTION_CLASS,
                }
              : {}),
            ...(dto.archived !== undefined ? { archived: dto.archived } : {}),
            ...displayUpdateData(existing.type, dto),
            ...retired.data,
            ...(dto.sort_order !== undefined
              ? { sort_order: dto.sort_order }
              : {}),
            ...(dto.print_on_invoice !== undefined
              ? { print_on_invoice: dto.print_on_invoice }
              : {}),
            ...englishLabelData(dto.label_en),
            ...(optionLabelsEn !== undefined
              ? { option_labels_en: optionLabelsEn }
              : {}),
          },
        });
        const { clearedVehicles } = await enforcePrintRules(
          tx,
          {
            tenantId: existing.tenant_id,
            entity: existing.entity,
            key: existing.key,
          },
          existing,
          updated,
          dto.print_existing_values,
        );

        const normalizedBefore = normalizeAuditValue(existing);
        const normalizedAfter = normalizeAuditValue(updated);
        const diff = computeAuditDiff(normalizedBefore, normalizedAfter);
        await this.auditService.recordTenantMutation(
          {
            entityType: 'CustomFieldDefinition',
            entityId: updated.id,
            action: AuditLogAction.UPDATE,
            actorUserId,
            before: normalizedBefore,
            after: Object.assign(
              {},
              normalizedAfter,
              retired.replaced.length > 0
                ? { option_replacements: retired.replaced }
                : {},
              clearedVehicles > 0
                ? { cleared_vehicle_values: clearedVehicles }
                : {},
            ),
            diff,
          },
          tx,
        );

        return withReservedKeyMark(updated);
      },
      dto.print_existing_values === 'CLEAR'
        ? CLEARING_TRANSACTION
        : CONVERSION_TRANSACTION,
    );
  }

  async reorderDefinitions(dto: ReorderCustomFieldDefinitionsDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.customFieldDefinition.findMany({
        where: { tenant_id: tenantId, entity: dto.entity },
        select: { id: true },
      });
      const existingIds = new Set(existing.map((d) => d.id));
      const orderedSet = new Set(dto.orderedIds);
      if (
        orderedSet.size !== dto.orderedIds.length ||
        existingIds.size !== orderedSet.size ||
        dto.orderedIds.some((id) => !existingIds.has(id))
      ) {
        throw new UnprocessableEntityException({
          code: CUSTOM_FIELD_REORDER_INVALID_CODE,
          message:
            'orderedIds must contain every definition of the entity exactly once',
        });
      }

      for (const [index, id] of dto.orderedIds.entries()) {
        await tx.customFieldDefinition.updateMany({
          where: { id, tenant_id: tenantId, entity: dto.entity },
          data: { sort_order: index },
        });
      }

      await this.auditService.recordTenantMutation(
        {
          entityType: 'CustomFieldDefinition',
          entityId: dto.entity,
          action: AuditLogAction.UPDATE,
          actorUserId,
          after: { entity: dto.entity, orderedIds: dto.orderedIds },
        },
        tx,
      );
    });

    return this.listDefinitions(dto.entity, true);
  }

  async exportCatalogueCsv(): Promise<string> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const definitions = await this.prisma.customFieldDefinition.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ entity: 'asc' }, { sort_order: 'asc' }, { createdAt: 'asc' }],
    });

    const header =
      'entity,key,label,type,purpose,personal_data,retention_class,archived';
    const rows = definitions.map((d) =>
      [
        escapeCsvCell(d.entity),
        escapeCsvCell(d.key),
        escapeCsvCell(d.label),
        escapeCsvCell(d.type),
        escapeCsvCell(d.purpose),
        escapeCsvCell(d.personal_data),
        escapeCsvCell(d.retention_class),
        escapeCsvCell(d.archived),
      ].join(','),
    );
    return [header, ...rows].join('\r\n');
  }

  async prepareEntityCustomFieldsWrite(
    entity: CustomFieldEntity,
    existingValues: unknown,
    incomingValues: Record<string, unknown>,
  ): Promise<Record<string, CustomFieldScalar>> {
    const tenantId = await this.tenantContext.getTenantId();
    const enabled = await this.isEnabledForTenant(tenantId);
    if (!enabled) {
      throw new ForbiddenException({
        code: CUSTOM_FIELDS_DISABLED_CODE,
        message: 'Custom fields are not enabled for this tenant.',
      });
    }

    const definitions = await this.prisma.customFieldDefinition.findMany({
      where: { tenant_id: tenantId, entity },
      select: { key: true, type: true, options: true, archived: true },
    });

    return validateAndMergeCustomFieldValues(
      definitions,
      existingValues,
      incomingValues,
    );
  }

  /**
   * Update-path variant: locks the entity row (FOR UPDATE), reads the current
   * custom_fields inside the transaction and merges against that, so parallel
   * writers and GDPR erasure cannot be overwritten with a stale snapshot.
   */
  async prepareEntityCustomFieldsWriteInTx(
    tx: Prisma.TransactionClient,
    entity: CustomFieldEntity,
    entityId: string,
    incomingValues: Record<string, unknown>,
  ): Promise<Record<string, CustomFieldScalar>> {
    const tenantId = await this.tenantContext.getTenantId();
    const enabled = await this.isEnabledForTenant(tenantId);
    if (!enabled) {
      throw new ForbiddenException({
        code: CUSTOM_FIELDS_DISABLED_CODE,
        message: 'Custom fields are not enabled for this tenant.',
      });
    }

    // A typed UPDATE holds the row lock until the transaction ends (like
    // FOR UPDATE, without raw SQL); the read below then sees the latest commit.
    const now = new Date();
    const where = { id: entityId, tenant_id: tenantId };
    const table = customFieldTable(tx, entity);
    const locked = await table.updateMany({ where, data: { updatedAt: now } });
    if (locked.count === 0) {
      throw new NotFoundException(`${entity} with ID ${entityId} not found`);
    }
    const current = await table.findFirst({
      where,
      select: { custom_fields: true },
    });

    const definitions = await tx.customFieldDefinition.findMany({
      where: { tenant_id: tenantId, entity },
      select: { key: true, type: true, options: true, archived: true },
    });

    return validateAndMergeCustomFieldValues(
      definitions,
      current?.custom_fields ?? {},
      incomingValues,
    );
  }

  async loadVisibilityDefs(
    entity: CustomFieldEntity,
  ): Promise<CustomFieldDefinitionLike[] | null> {
    const tenantId = await this.tenantContext.getTenantId();
    const enabled = await this.isEnabledForTenant(tenantId);
    if (!enabled) {
      return null;
    }

    return this.prisma.customFieldDefinition.findMany({
      where: { tenant_id: tenantId, entity, archived: false },
      select: {
        key: true,
        type: true,
        options: true,
        retired_options: true,
        archived: true,
        searchable: true,
      },
    });
  }

  projectVisibleCustomFieldsWithDefs(
    rawValues: unknown,
    activeDefs: ReadonlyArray<{ key: string }> | null,
  ): Record<string, CustomFieldScalar> | undefined {
    if (activeDefs === null) {
      return undefined;
    }

    return filterVisibleCustomFieldValues(rawValues, activeDefs);
  }

  async projectVisibleCustomFields(
    entity: CustomFieldEntity,
    rawValues: unknown,
  ): Promise<Record<string, CustomFieldScalar> | undefined> {
    const activeDefs = await this.loadVisibilityDefs(entity);
    return this.projectVisibleCustomFieldsWithDefs(rawValues, activeDefs);
  }
}
