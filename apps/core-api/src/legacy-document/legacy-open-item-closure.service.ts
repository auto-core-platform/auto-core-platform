import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  LegacyDocumentType,
  MigrationRunStatus,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { OPEN_ITEMS_CLOSURE_KIND } from '../import/legacy-open-item-closure.kind.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type {
  CloseLegacyOpenItemsDto,
  LegacyOpenItemClosureCandidateDto,
} from './legacy-open-item-closure.dto.js';
import { LEGACY_OPEN_ITEM_CLOSURE_ERROR_CODES } from './legacy-open-item-closure.errors.js';
import { sumToMoney } from './legacy-open-item.view.js';

type Client = Prisma.TransactionClient;

/** The published, not yet replaced open items of one legal entity. */
function currentOfEntity(
  tenantId: string,
  legalEntityId: string,
): Prisma.LegacyDocumentWhereInput {
  return {
    tenant_id: tenantId,
    legal_entity_id: legalEntityId,
    doc_type: LegacyDocumentType.OPEN_ITEM,
    superseded_by_run_id: null,
    migration_run: { status: MigrationRunStatus.APPLIED },
  };
}

/** What the confirmation shows: open items, their sum and the snapshot day; null without a stock. */
async function readStock(
  client: Client,
  tenantId: string,
  legalEntityId: string,
) {
  const where = currentOfEntity(tenantId, legalEntityId);
  const [all, open, runs] = await Promise.all([
    client.legacyDocument.aggregate({
      where,
      _sum: { remaining_amount: true },
      _count: { _all: true },
    }),
    client.legacyDocument.count({
      where: { ...where, remaining_amount: { not: new Prisma.Decimal(0) } },
    }),
    client.migrationRun.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        status: MigrationRunStatus.APPLIED,
        legacy_documents: { some: where },
      },
      select: { source_system: true, manifest_json: true },
    }),
  ]);
  if (all._count._all === 0) {
    return null;
  }
  const days = runs
    .map(
      (run) =>
        (run.manifest_json as { open_items_as_of?: string } | null)
          ?.open_items_as_of ?? '',
    )
    .sort();
  return {
    count: open,
    remaining_amount: sumToMoney(all._sum.remaining_amount),
    as_of: days[days.length - 1] ?? '',
    source_system: runs[0]?.source_system ?? '',
  };
}

/**
 * Closes the legacy open items of one legal entity (AUT-2970): an empty, published run supersedes the
 * current snapshot. No row is deleted, so the items stay as evidence.
 */
@Injectable()
export class LegacyOpenItemClosureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async preview(): Promise<{
    legal_entities: LegacyOpenItemClosureCandidateDto[];
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const stocks = await Promise.all(
      entities.map(async (entity) => {
        const stock = await readStock(this.prisma, tenantId, entity.id);
        return stock
          ? {
              legal_entity_id: entity.id,
              legal_entity_name: entity.name,
              count: stock.count,
              remaining_amount: stock.remaining_amount,
              as_of: stock.as_of,
            }
          : null;
      }),
    );
    return { legal_entities: stocks.filter((stock) => stock !== null) };
  }

  async close(dto: CloseLegacyOpenItemsDto): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction((tx) => this.closeInTx(tx, tenantId, dto));
  }

  private async closeInTx(
    tx: Client,
    tenantId: string,
    dto: CloseLegacyOpenItemsDto,
  ): Promise<void> {
    const legalEntityId = dto.legal_entity_id;
    // Same row lock as publishing a snapshot, so an import and a closure never interleave.
    const locked = await tx.legalEntity.updateMany({
      where: { id: legalEntityId, tenant_id: tenantId },
      data: { updatedAt: new Date() },
    });
    if (locked.count === 0) {
      throw new NotFoundException();
    }
    const stock = await readStock(tx, tenantId, legalEntityId);
    if (!stock) {
      throw new ConflictException({
        code: LEGACY_OPEN_ITEM_CLOSURE_ERROR_CODES.NOTHING_TO_CLOSE,
        message: 'There are no legacy open items to close',
      });
    }
    if (
      stock.count !== dto.expected_count ||
      stock.remaining_amount !== dto.expected_remaining_amount ||
      stock.as_of !== dto.expected_as_of
    ) {
      throw new ConflictException({
        code: LEGACY_OPEN_ITEM_CLOSURE_ERROR_CODES.CLOSURE_OUTDATED,
        message: 'The legacy open items changed since the confirmation',
      });
    }
    const manifest = {
      kind: OPEN_ITEMS_CLOSURE_KIND,
      open_items_as_of: stock.as_of,
      closed_count: stock.count,
      control_sum: stock.remaining_amount,
    };
    const today = viennaIsoDay(new Date());
    const run = await tx.migrationRun.create({
      data: {
        tenant_id: tenantId,
        source_system: stock.source_system,
        legal_entity_id: legalEntityId,
        name: `Open items closed ${today}`,
        cutover_date: new Date(`${today}T00:00:00.000Z`),
        status: MigrationRunStatus.APPLIED,
        manifest_json: manifest,
        manifest_sha256: createHash('sha256')
          .update(JSON.stringify(manifest))
          .digest('hex'),
      },
    });
    await tx.legacyDocument.updateMany({
      where: currentOfEntity(tenantId, legalEntityId),
      data: { superseded_by_run_id: run.id },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'LegalEntity',
        entityId: legalEntityId,
        action: AuditLogAction.UPDATE,
        source: 'legacy_open_item_closure',
        after: { ...manifest, migration_run_id: run.id },
      },
      tx,
    );
  }
}
