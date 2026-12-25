import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ImportEntityType, Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { pricingDay } from '../parts-pricing.load.js';
import { PartsPricingService } from '../parts-pricing.service.js';
import { findOverlaps } from '../rule-checks.js';
import type { PriceImportResultDto } from './price-import.dto.js';
import {
  PRICE_IMPORT_FILES,
  readPriceImportFile,
  type PriceImportFile,
  type PriceImportIssue,
  type PriceImportTables,
} from './price-import.files.js';
import {
  key,
  planPriceImport,
  type PriceImportPlan,
  type PriceImportRefs,
} from './price-import.plan.js';

export type PriceImportUploads = Partial<
  Record<PriceImportFile, { buffer: Buffer }[]>
>;

const MAX_ISSUES = 500;

type Tx = Prisma.TransactionClient;
type CodeIds = Map<string, string>;

/** The part of the three coded Prisma models the import writes through. */
type CodeDelegate = {
  findMany(args: object): Promise<{ id: string; code: string }[]>;
  updateMany(args: object): Promise<unknown>;
  create(args: object): Promise<{ id: string }>;
};

const namedRows = (rows: readonly { code: string; name: string }[]) =>
  rows.map(({ code, name }) => ({ code, data: { name } }));

/** Updates the rows that have the code, creates the others, and returns every id by code. */
async function upsertByCode(
  model: CodeDelegate,
  tenantId: string,
  items: readonly { code: string; data: object }[],
): Promise<CodeIds> {
  const rows = await model.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, code: true },
  });
  const ids = new Map(rows.map((row) => [key(row.code), row.id]));
  for (const { code, data } of items) {
    const id = ids.get(key(code));
    if (id) {
      await model.updateMany({ where: { id, tenant_id: tenantId }, data });
    } else {
      const created = await model.create({
        data: { ...data, tenant_id: tenantId, code },
      });
      ids.set(key(code), created.id);
    }
  }
  return ids;
}

const BATCH_SIZE = 1000;

function batches<T>(rows: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / BATCH_SIZE) }, (_, i) =>
    rows.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE),
  );
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return [...groups.values()];
}

const byKey = <T>(rows: { name: string; id: T }[]) =>
  new Map(rows.map((row) => [key(row.name), row.id]));

function column(tables: PriceImportTables, name: string): string[] {
  return Object.values(tables)
    .flatMap((rows) => (rows ?? []).map((row) => row.cells[name] ?? ''))
    .filter(Boolean);
}

@Injectable()
export class PriceImportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(PartsPricingService)
    private readonly pricing: PartsPricingService,
  ) {}

  /** A preview writes nothing; applying writes everything or, when a row failed, nothing. */
  async run(
    uploads: PriceImportUploads,
    apply: boolean,
  ): Promise<PriceImportResultDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { tables, issues } = this.read(uploads);
    const refs = await this.loadRefs(tenantId, tables);
    const today = await pricingDay(this.prisma, tenantId, null);
    const plan = planPriceImport(tables, refs, today, issues);
    const applied = apply && plan.issues.length === 0;
    if (applied) {
      await this.prisma.$transaction((tx) => this.write(tx, tenantId, plan), {
        timeout: 120_000,
      });
    }
    return toResult(plan, applied);
  }

  private read(uploads: PriceImportUploads) {
    const issues: PriceImportIssue[] = [];
    const tables: PriceImportTables = {};
    for (const file of Object.keys(PRICE_IMPORT_FILES) as PriceImportFile[]) {
      const upload = uploads[file]?.[0];
      if (upload) {
        tables[file] = readPriceImportFile(file, upload.buffer, issues);
      }
    }
    if (Object.keys(tables).length === 0) {
      throw new BadRequestException({
        code: 'PARTS_PRICING_REFERENCE_UNKNOWN',
        message: 'No import file was sent.',
      });
    }
    return { tables, issues };
  }

  private async loadRefs(
    tenantId: string,
    tables: PriceImportTables,
  ): Promise<PriceImportRefs> {
    const where = { tenant_id: tenantId };
    const select = { id: true, code: true };
    const [brands, revenueGroups, partGroups, priceLists, groups] =
      await Promise.all([
        this.prisma.brand.findMany({
          where,
          select: { id: true, name: true },
        }),
        this.prisma.revenueGroup.findMany({
          where,
          select: { id: true, name: true },
        }),
        this.prisma.partsGroup.findMany({ where, select }),
        this.prisma.partsPriceList.findMany({ where, select }),
        this.prisma.partsPriceGroup.findMany({ where, select }),
      ]);
    const byCode = (rows: { id: string; code: string }[]) =>
      new Map(rows.map((row) => [key(row.code), row.id]));
    return {
      brands: byKey(brands),
      revenueGroups: byKey(revenueGroups),
      partGroups: byCode(partGroups),
      priceLists: byCode(priceLists),
      groups: byCode(groups),
      parts: await this.partRefs(tenantId, [
        ...column({ parts: tables.parts }, 'external_id'),
        ...column(tables, 'part_external_id'),
      ]),
      customers: await this.externalIds(
        tenantId,
        ImportEntityType.CUSTOMER,
        column({ customers: tables.customers }, 'external_id'),
      ),
    };
  }

  /** External ids of earlier imports; an id that two sources give to different records is left out. */
  private async externalIds(
    tenantId: string,
    entityType: ImportEntityType,
    externalIds: string[],
  ): Promise<Map<string, string>> {
    if (externalIds.length === 0) return new Map();
    const rows = await this.prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: entityType,
        external_id: { in: externalIds },
      },
      select: { external_id: true, entity_id: true },
    });
    const found = new Map<string, Set<string>>();
    for (const row of rows) {
      const ids = found.get(key(row.external_id)) ?? new Set<string>();
      found.set(key(row.external_id), ids.add(row.entity_id));
    }
    return new Map(
      [...found]
        .filter(([, ids]) => ids.size === 1)
        .map(([externalId, ids]) => [externalId, [...ids][0]]),
    );
  }

  /** A part is named by its external id, else by its article number. */
  private async partRefs(
    tenantId: string,
    refs: string[],
  ): Promise<Map<string, string>> {
    if (refs.length === 0) return new Map();
    const bySku = await this.prisma.catalogItem.findMany({
      where: { tenant_id: tenantId, sku: { in: refs } },
      select: { id: true, sku: true },
    });
    const mapped = await this.externalIds(
      tenantId,
      ImportEntityType.PART,
      refs,
    );
    return new Map([
      ...bySku.map((row) => [key(row.sku), row.id] as const),
      ...mapped,
    ]);
  }

  private async write(
    tx: Tx,
    tenantId: string,
    plan: PriceImportPlan,
  ): Promise<void> {
    const partGroups = await upsertByCode(
      tx.partsGroup,
      tenantId,
      namedRows(plan.partGroups),
    );
    const priceLists = await upsertByCode(
      tx.partsPriceList,
      tenantId,
      namedRows(plan.priceLists),
    );
    const groups = await this.writeGroups(tx, tenantId, plan);
    await this.writeRules(tx, tenantId, plan, {
      partGroups,
      priceLists,
      groups,
    });
    await this.writeListPrices(tx, tenantId, plan, priceLists);
    await this.writeAssignments(tx, tenantId, plan, { partGroups, groups });
  }

  private async writeGroups(
    tx: Tx,
    tenantId: string,
    plan: PriceImportPlan,
  ): Promise<CodeIds> {
    if (plan.groups.some((group) => group.isDefault)) {
      await tx.partsPriceGroup.updateMany({
        where: { tenant_id: tenantId, is_default: true },
        data: { is_default: false },
      });
    }
    return upsertByCode(
      tx.partsPriceGroup,
      tenantId,
      plan.groups.map(({ code, name, isDefault }) => ({
        code,
        data: {
          name,
          ...(isDefault === null ? {} : { is_default: isDefault }),
        },
      })),
    );
  }

  /** The file holds the whole rule list of a group; a rule keeps its id when its sequence stays. */
  private async writeRules(
    tx: Tx,
    tenantId: string,
    plan: PriceImportPlan,
    ids: { partGroups: CodeIds; priceLists: CodeIds; groups: CodeIds },
  ): Promise<void> {
    for (const [groupCode, rules] of plan.rules) {
      const groupId = ids.groups.get(groupCode)!;
      const stored = await tx.partsPriceRule.findMany({
        where: { tenant_id: tenantId, group_id: groupId, is_active: true },
        select: { id: true, sequence: true },
      });
      const bySequence = new Map(stored.map((r) => [r.sequence, r.id]));
      await this.pricing.replaceRules(
        tx,
        tenantId,
        groupId,
        rules.map(({ part_group_code, price_list_code, ...rule }) => ({
          ...rule,
          id: bySequence.get(rule.sequence),
          parts_group_id: part_group_code
            ? ids.partGroups.get(part_group_code)!
            : null,
          price_list_id: price_list_code
            ? ids.priceLists.get(price_list_code)!
            : null,
        })),
      );
    }
  }

  private async writeListPrices(
    tx: Tx,
    tenantId: string,
    plan: PriceImportPlan,
    priceLists: CodeIds,
  ): Promise<void> {
    // The last row of a list, part and day wins.
    const rows = new Map(
      plan.listPrices.map((row) => {
        const data = {
          tenant_id: tenantId,
          price_list_id: priceLists.get(row.listCode)!,
          catalog_item_id: row.partId,
          price: row.price,
          valid_from: new Date(`${row.validFrom}T00:00:00.000Z`),
        };
        return [
          `${data.price_list_id}:${row.partId}:${row.validFrom}`,
          data,
        ] as const;
      }),
    );
    if (rows.size === 0) return;
    const perListAndDay = groupBy(
      [...rows.values()],
      (row) => `${row.price_list_id}:${row.valid_from.toISOString()}`,
    );
    for (const sameDay of perListAndDay) {
      for (const batch of batches(sameDay)) {
        await tx.partsPriceListItem.deleteMany({
          where: {
            tenant_id: tenantId,
            price_list_id: batch[0].price_list_id,
            valid_from: batch[0].valid_from,
            catalog_item_id: { in: batch.map((row) => row.catalog_item_id) },
          },
        });
      }
    }
    for (const batch of batches([...rows.values()])) {
      await tx.partsPriceListItem.createMany({ data: batch });
    }
  }

  /** One update per target group, not per row. */
  private async writeAssignments(
    tx: Tx,
    tenantId: string,
    plan: PriceImportPlan,
    ids: { partGroups: CodeIds; groups: CodeIds },
  ): Promise<void> {
    const parts = new Map(plan.partAssignments.map((row) => [row.partId, row]));
    for (const sameGroup of groupBy(
      [...parts.values()],
      (r) => r.partGroupCode,
    )) {
      for (const batch of batches(sameGroup)) {
        await tx.catalogItem.updateMany({
          where: {
            id: { in: batch.map((row) => row.partId) },
            tenant_id: tenantId,
          },
          data: {
            parts_group_id: ids.partGroups.get(batch[0].partGroupCode)!,
          },
        });
      }
    }
    for (const sameChange of groupBy(
      mergedCustomers(plan),
      (row) => `${row.groupCode}:${row.showDiscount}`,
    )) {
      const { groupCode, showDiscount } = sameChange[0];
      for (const batch of batches(sameChange)) {
        await tx.customer.updateMany({
          where: {
            id: { in: batch.map((row) => row.customerId) },
            tenant_id: tenantId,
          },
          data: {
            ...(groupCode
              ? { parts_price_group_id: ids.groups.get(groupCode)! }
              : {}),
            ...(showDiscount === null
              ? {}
              : { show_parts_discount: showDiscount }),
          },
        });
      }
    }
  }
}

/** One entry per customer; a later row changes only the cells it fills. */
function mergedCustomers(plan: PriceImportPlan) {
  const merged = new Map<string, PriceImportPlan['customerAssignments'][0]>();
  for (const row of plan.customerAssignments) {
    const before = merged.get(row.customerId);
    merged.set(row.customerId, {
      customerId: row.customerId,
      groupCode: row.groupCode ?? before?.groupCode ?? null,
      showDiscount: row.showDiscount ?? before?.showDiscount ?? null,
    });
  }
  return [...merged.values()];
}

function toResult(
  plan: PriceImportPlan,
  applied: boolean,
): PriceImportResultDto {
  const perGroup = new Map<string, number>();
  for (const { groupCode } of plan.customerAssignments) {
    if (groupCode) {
      perGroup.set(groupCode, (perGroup.get(groupCode) ?? 0) + 1);
    }
  }
  return {
    applied,
    counts: {
      part_groups: plan.partGroups.length,
      price_lists: plan.priceLists.length,
      list_prices: plan.listPrices.length,
      groups: plan.groups.length,
      rules: [...plan.rules.values()].reduce((sum, r) => sum + r.length, 0),
      parts: plan.partAssignments.length,
      customers: plan.customerAssignments.length,
    },
    errors: plan.issues.slice(0, MAX_ISSUES),
    expired_rules: plan.expired.slice(0, MAX_ISSUES),
    overlaps: [...plan.rules]
      .flatMap(([groupCode, rules]) =>
        findOverlaps(
          rules.map(({ part_group_code, price_list_code, ...rule }) => ({
            ...rule,
            parts_group_id: part_group_code,
            price_list_id: price_list_code,
          })),
        ).map((overlap) => ({ group_code: groupCode, ...overlap })),
      )
      .slice(0, MAX_ISSUES),
    customers_per_group: [...perGroup].map(([group_code, customer_count]) => ({
      group_code,
      customer_count,
    })),
  };
}
