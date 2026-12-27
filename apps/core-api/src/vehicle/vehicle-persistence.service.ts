import type { ExistingVinHolder } from './vehicle-vin-duplicate.js';
import { resolveVehicleMakeBrandId } from './vehicle-make-brand.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  ImportEntityType,
  Prisma,
  VehicleNoticeStatus,
  VehicleRecordSource,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  attachLegacyIds,
  findExternalEntityIds,
} from '../import/import-external-id.store.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { salesOrdersHistorySlice } from '../common/queries/entity-history.query.js';
import {
  DEFAULT_HISTORY_LIMIT,
  resolveHistoryPagination,
} from '../common/utils/history-pagination.util.js';
import {
  loadVehicleOpenOrdersAndTotals,
  vehicleHistoryIncludes,
} from './vehicle-detail-history.query.js';
import { loadVehicleOtherCustomers } from './vehicle-other-customers.query.js';
import { pickerlOrderMatch } from '../workshop/workshop-pickerl.helpers.js';
import type { ExistingVehicleIdentity } from './vehicle-write.mapper.js';
import { buildVehicleIdentityGuard } from './vehicle-write.mapper.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  activeOnDay,
  OPEN_DUE_DATE_LIMIT,
  OPEN_NOTICE_DETAIL_LIMIT,
} from './vehicle-party.query.js';
import { dayToDate } from './vehicle-party-date.util.js';
import {
  buildPickerlDueBuckets,
  pickerlDueOrderBy,
  type PickerlDueBucketFilter,
} from './pickerl/pickerl-due-buckets.js';
import { withPlateNormalized } from './vehicle-plate.util.js';
import {
  lockVehicleForPartyWrite,
  partyWriteContext,
  setOwnerInTx,
} from './vehicle-party.writer.js';

/** Merges incoming custom_fields against the row state locked inside `tx`. */
export type ResolveCustomFields = (
  tx: Prisma.TransactionClient,
) => Promise<Prisma.InputJsonValue>;

export interface VehicleListQuery {
  tenantId: string;
  search?: string;
  where: Prisma.VehicleWhereInput;
  orderBy: Prisma.VehicleOrderByWithRelationInput[];
  skip: number;
  take: number;
}

/** Customer fields shown next to a party. */
export const PARTY_CUSTOMER_SUMMARY = {
  select: {
    id: true,
    type: true,
    company_name: true,
    first_name: true,
    last_name: true,
  },
} as const;

const OPEN_PICKERL_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

function withoutIds(ids: readonly string[]) {
  return ids.length > 0 ? { id: { notIn: [...ids] } } : {};
}

@Injectable()
export class VehiclePersistenceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findIdentityForUpdate(
    id: string,
    tenantId: string,
  ): Promise<ExistingVehicleIdentity | null> {
    return this.prisma.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      select: {
        id: true,
        vin: true,
        plate: true,
        identity_resolution_generation: true,
        identity_resolution_token: true,
      },
    });
  }

  async findVehicleCustomFields(
    id: string,
    tenantId: string,
  ): Promise<unknown> {
    const row = await this.prisma.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      select: { custom_fields: true },
    });
    return row?.custom_fields ?? {};
  }

  /** The vehicle of the tenant that holds the VIN (AUT-1747), without the one being written. */
  async findVehicleByVin(
    tenantId: string,
    vin: string,
    excludeVehicleId?: string,
  ): Promise<ExistingVinHolder | null> {
    return this.prisma.vehicle.findFirst({
      where: {
        tenant_id: tenantId,
        vin,
        ...(excludeVehicleId ? { id: { not: excludeVehicleId } } : {}),
      },
      select: {
        id: true,
        make: true,
        model: true,
        plate: true,
        customer: {
          select: { first_name: true, last_name: true, company_name: true },
        },
      },
    });
  }

  async customerExists(customerId: string, tenantId: string): Promise<boolean> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    return Boolean(customer);
  }

  /** AUT-2148: resolves a free-text make to the tenant's vehicle-make brand (name or alias). */
  findMakeBrandId(tenantId: string, make: string): Promise<number | null> {
    return resolveVehicleMakeBrandId(this.prisma, tenantId, make);
  }

  async createVehicle(data: Prisma.VehicleUncheckedCreateInput) {
    const { customer_id: customerId, ...vehicleData } = data;
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.vehicle.create({
        data: withPlateNormalized(vehicleData),
        include: { customer: true },
      });
      if (!customerId) {
        return created;
      }
      await setOwnerInTx(
        tx,
        partyWriteContext(created.tenant_id),
        created.id,
        customerId,
        VehicleRecordSource.MANUAL,
      );
      return tx.vehicle.findFirstOrThrow({
        where: { id: created.id, tenant_id: created.tenant_id },
        include: { customer: true },
      });
    });
  }

  /** Returns the number of rows matched by the identity guard (0 when stale). */
  async updateIfIdentityUnchanged(
    id: string,
    tenantId: string,
    existingVehicle: ExistingVehicleIdentity,
    data: Prisma.VehicleUncheckedUpdateManyInput,
    resolveCustomFields?: ResolveCustomFields,
    expectedWhere?: Prisma.VehicleWhereInput,
  ): Promise<number> {
    // customer_id is written by setOwnerInTx only, together with the OWNER party.
    const vehicleData = { ...data };
    delete vehicleData.customer_id;
    if (resolveCustomFields) {
      // custom_fields: lock + merge + guarded write in one transaction.
      return this.prisma.$transaction(async (tx) => {
        vehicleData.custom_fields = await resolveCustomFields(tx);
        const { count } = await tx.vehicle.updateMany({
          where: buildVehicleIdentityGuard(
            id,
            tenantId,
            existingVehicle,
            expectedWhere,
          ),
          data: withPlateNormalized(vehicleData),
        });
        return count;
      });
    }
    const { count } = await this.prisma.vehicle.updateMany({
      where: buildVehicleIdentityGuard(
        id,
        tenantId,
        existingVehicle,
        expectedWhere,
      ),
      data: withPlateNormalized(vehicleData),
    });
    return count;
  }

  /**
   * Same guarded update, plus the OWNER hand-over for the new main contact, in one
   * transaction. Returns 0 (and writes nothing) when the identity guard is stale.
   */
  async updateIfIdentityUnchangedWithMainContact(input: {
    id: string;
    tenantId: string;
    existingVehicle: ExistingVehicleIdentity;
    data: Prisma.VehicleUncheckedUpdateManyInput;
    customerId: string | null;
    today: string;
    ownerValidFrom?: string;
    keepPartyIds?: string[];
    resolveCustomFields?: ResolveCustomFields;
    expectedWhere?: Prisma.VehicleWhereInput;
  }): Promise<number> {
    const { id, tenantId, existingVehicle, customerId, today, expectedWhere } =
      input;
    // customer_id is written by setOwnerInTx only, together with the OWNER party.
    const data = { ...input.data };
    delete data.customer_id;
    return this.prisma.$transaction(async (tx) => {
      // Lock first: the "customer unchanged" decision must see what the previous writer committed.
      await lockVehicleForPartyWrite(tx, tenantId, id);
      if (input.resolveCustomFields) {
        data.custom_fields = await input.resolveCustomFields(tx);
      }
      const current = await tx.vehicle.findFirst({
        where: { id, tenant_id: tenantId },
        select: { customer_id: true },
      });
      const { count } = await tx.vehicle.updateMany({
        where: buildVehicleIdentityGuard(
          id,
          tenantId,
          existingVehicle,
          expectedWhere,
        ),
        data: withPlateNormalized(data),
      });
      // Repeating the current customer is not a change: no party is invented or moved.
      if (count > 0 && current?.customer_id !== customerId) {
        await setOwnerInTx(
          tx,
          { tenantId, today },
          id,
          customerId,
          VehicleRecordSource.MANUAL,
          input.ownerValidFrom,
          input.keepPartyIds,
        );
      }
      return count;
    });
  }

  async vehicleExists(
    id: string,
    tenantId: string,
    matching?: Prisma.VehicleWhereInput,
  ): Promise<boolean> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { ...matching, id, tenant_id: tenantId },
      select: { id: true },
    });
    return Boolean(vehicle);
  }

  async findVehicleWithCustomer(id: string, tenantId: string) {
    return this.prisma.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      include: { customer: true },
    });
  }

  async findVehicleDetail(
    id: string,
    tenantId: string,
    authorizedSiteIds: string[],
    invoiceSiteWhere: Prisma.InvoiceWhereInput = {
      site_id: { in: authorizedSiteIds },
    },
    pagination = resolveHistoryPagination(),
  ) {
    const scope = {
      tenantId,
      authorizedSiteIds,
      invoiceSiteWhere,
      pagination,
    };
    const historySlice = { take: DEFAULT_HISTORY_LIMIT };
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        customer: true,
        location: true,
        reserved_for_customer: true,
        sales_orders: {
          ...salesOrdersHistorySlice(historySlice),
          where: { site_id: { in: authorizedSiteIds } },
        },
        ...vehicleHistoryIncludes(scope),
        purchases: {
          where: { site_id: { in: authorizedSiteIds } },
          orderBy: { createdAt: 'desc' },
        },
        sales: {
          where: { site_id: { in: authorizedSiteIds } },
          orderBy: { createdAt: 'desc' },
          include: {
            invoice: {
              select: { id: true, invoice_number: true, tax_mode: true },
            },
          },
        },
        inspection_records: {
          orderBy: { inspected_on: 'desc' },
          select: {
            inspected_on: true,
            plaketten_valid_until_year: true,
            plaketten_valid_until_month: true,
            source: true,
            external_inspection_result_id: true,
          },
        },
        parties: {
          where: {
            tenant_id: tenantId,
            ...activeOnDay(dayToDate(viennaIsoDay(new Date())) as Date),
          },
          orderBy: [{ role: 'asc' }, { id: 'asc' }],
          take: OPEN_DUE_DATE_LIMIT,
          include: { customer: PARTY_CUSTOMER_SUMMARY },
        },
        notices: {
          where: { tenant_id: tenantId, status: VehicleNoticeStatus.OPEN },
          orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
          take: OPEN_NOTICE_DETAIL_LIMIT,
          select: {
            id: true,
            type: true,
            body: true,
            resolved_workshop_order_id: true,
            title: true,
            due_date: true,
            due_mileage: true,
            external_ref: true,
            source: true,
          },
        },
      },
    });
    if (!vehicle) return null;
    const [detail] = await attachLegacyIds(
      this.prisma,
      { tenantId, entityType: ImportEntityType.VEHICLE },
      [vehicle],
    );
    return {
      ...detail,
      ...(await loadVehicleOpenOrdersAndTotals(this.prisma, id, scope)),
      other_customers: await loadVehicleOtherCustomers(this.prisma, {
        ...scope,
        vehicleId: id,
        holderId: vehicle.customer_id,
        today: viennaIsoDay(new Date()),
      }),
    };
  }

  async listVehicles(query: VehicleListQuery) {
    const { tenantId, orderBy, skip, take } = query;
    const legacyEntityIds = query.search
      ? await findExternalEntityIds(this.prisma, {
          tenantId,
          entityType: ImportEntityType.VEHICLE,
          externalId: query.search,
        })
      : [];
    const where: Prisma.VehicleWhereInput = {
      ...query.where,
      tenant_id: tenantId,
      ...(legacyEntityIds.length
        ? { OR: [...(query.where.OR ?? []), { id: { in: legacyEntityIds } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.vehicle.findMany({
        where,
        include: {
          customer: true,
          location: true,
          reserved_for_customer: true,
        },
        skip,
        take,
        orderBy,
      }),
      this.prisma.vehicle.count({ where }),
    ]);
    return {
      rows: await attachLegacyIds(
        this.prisma,
        { tenantId, entityType: ImportEntityType.VEHICLE },
        rows,
      ),
      total,
    };
  }

  /** Due months ('YYYY-MM') that have Pickerl contact logs in the tenant (a handful, not one per vehicle). */
  async findPickerlContactDueMonths(tenantId: string): Promise<string[]> {
    const rows = await this.prisma.pickerlContactLog.findMany({
      where: { tenant_id: tenantId, due_month: { not: null } },
      distinct: ['due_month'],
      select: { due_month: true },
    });
    return rows.flatMap((row) => (row.due_month ? [row.due_month] : []));
  }

  /**
   * Vehicle/due month pairs whose latest contact (the one the list shows) has `outcome` (AUT-1812).
   */
  async findPickerlLatestOutcomeMatches(
    tenantId: string,
    outcome: 'NO_ANSWER' | 'DECLINED',
    excludedLogIds: readonly string[] = [],
  ): Promise<{ vehicleId: string; dueMonth: string | null }[]> {
    const withOutcome = await this.prisma.pickerlContactLog.findMany({
      where: { tenant_id: tenantId, outcome, ...withoutIds(excludedLogIds) },
      distinct: ['vehicle_id'],
      select: { vehicle_id: true },
    });
    if (withOutcome.length === 0) {
      return [];
    }
    const latest = await this.prisma.pickerlContactLog.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: withOutcome.map((row) => row.vehicle_id) },
        ...withoutIds(excludedLogIds),
      },
      orderBy: [{ contacted_at: 'desc' }, { created_at: 'desc' }],
      distinct: ['vehicle_id', 'due_month'],
      select: { vehicle_id: true, due_month: true, outcome: true },
    });
    return latest
      .filter((row) => row.outcome === outcome)
      .map((row) => ({ vehicleId: row.vehicle_id, dueMonth: row.due_month }));
  }

  /** Contacts with someone who is no longer the keeper of the vehicle: the list ignores them (AUT-3671). */
  async findPickerlFormerKeeperLogIds(tenantId: string): Promise<string[]> {
    const rows = await this.prisma.pickerlContactLog.findMany({
      where: { tenant_id: tenantId },
      select: {
        id: true,
        customer_id: true,
        vehicle: { select: { customer_id: true } },
      },
    });
    return rows
      .filter((row) => row.customer_id !== row.vehicle.customer_id)
      .map((row) => row.id);
  }

  /** Customers with a phone consent ledger entry for the Pickerl/service purposes. */
  async findPhoneConsentCandidateVehicles(tenantId: string) {
    const customerIds = await this.findPhoneConsentCandidateIds(tenantId);
    return this.prisma.vehicle.findMany({
      where: { tenant_id: tenantId, customer_id: { in: customerIds } },
      select: { id: true, customer_id: true, site_id: true },
    });
  }

  private async findPhoneConsentCandidateIds(
    tenantId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.customerConsent.findMany({
      where: {
        tenant_id: tenantId,
        channel: 'PHONE',
        purpose: { in: ['PICKERL_REMINDER', 'SERVICE_REMINDER'] },
      },
      distinct: ['customer_id'],
      select: { customer_id: true },
    });
    return rows.map((row) => row.customer_id);
  }

  /**
   * Vehicle/due month pairs whose latest contact carries a follow-up day up to `day` (Vienna day,
   * YYYY-MM-DD) (AUT-1813).
   */
  async findPickerlFollowUpDueMatches(
    tenantId: string,
    day: string,
    excludedLogIds: readonly string[] = [],
  ): Promise<{ vehicleId: string; dueMonth: string | null }[]> {
    const dueUntil = new Date(`${day}T00:00:00.000Z`);
    const withFollowUp = await this.prisma.pickerlContactLog.findMany({
      where: {
        tenant_id: tenantId,
        follow_up_on: { lte: dueUntil },
        ...withoutIds(excludedLogIds),
      },
      distinct: ['vehicle_id'],
      select: { vehicle_id: true },
    });
    if (withFollowUp.length === 0) {
      return [];
    }
    const latest = await this.prisma.pickerlContactLog.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: withFollowUp.map((row) => row.vehicle_id) },
        ...withoutIds(excludedLogIds),
      },
      orderBy: [{ contacted_at: 'desc' }, { created_at: 'desc' }],
      distinct: ['vehicle_id', 'due_month'],
      select: { vehicle_id: true, due_month: true, follow_up_on: true },
    });
    return latest
      .filter(
        (row) => row.follow_up_on !== null && row.follow_up_on <= dueUntil,
      )
      .map((row) => ({ vehicleId: row.vehicle_id, dueMonth: row.due_month }));
  }

  /**
   * One page of the Pickerl due list, ranked, filtered and counted in the database (AUT-1820): the
   * list order is split into status buckets, each counted, and only the buckets the page overlaps are read.
   */
  async findPickerlDueRankedPage(
    tenantId: string,
    filter: PickerlDueBucketFilter,
    page: { offset: number; limit: number },
  ): Promise<{ ids: string[]; total: number }> {
    const buckets = buildPickerlDueBuckets(tenantId, filter);
    const counts = await Promise.all(
      buckets.map((bucket) =>
        this.prisma.vehicle.count({ where: bucket.where }),
      ),
    );
    const total = counts.reduce((sum, count) => sum + count, 0);

    const pageEnd = page.offset + page.limit;
    const reads: Promise<string[]>[] = [];
    let bucketStart = 0;
    buckets.forEach((bucket, index) => {
      const bucketEnd = bucketStart + counts[index];
      const from = Math.max(page.offset, bucketStart);
      const to = Math.min(pageEnd, bucketEnd);
      if (from < to) {
        reads.push(
          this.prisma.vehicle
            .findMany({
              where: bucket.where,
              orderBy: pickerlDueOrderBy(bucket, filter.today),
              skip: from - bucketStart,
              take: to - from,
              select: { id: true },
            })
            .then((rows) => rows.map((row) => row.id)),
        );
      }
      bucketStart = bucketEnd;
    });
    const ids = (await Promise.all(reads)).flat();
    return { ids, total };
  }

  async findPickerlVehiclesByIds(tenantId: string, ids: string[]) {
    if (ids.length === 0) {
      return [];
    }
    return this.prisma.vehicle.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      include: {
        customer: true,
        inspection_records: {
          // Same-day tie-break as the persisted due state: the attach step sorts ascending by day and keeps
          // the tie order, so the later expiry must come last here to be the record SQL ranked by.
          orderBy: [
            { inspected_on: 'desc' },
            { plaketten_valid_until_year: 'asc' },
            { plaketten_valid_until_month: 'asc' },
          ],
          select: {
            inspected_on: true,
            plaketten_valid_until_year: true,
            plaketten_valid_until_month: true,
            source: true,
            external_inspection_result_id: true,
          },
        },
      },
    });
  }

  async findOpenPickerlOrders(
    tenantId: string,
    siteIds: readonly string[],
    vehicleIds: string[],
  ) {
    return this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: [...siteIds] },
        vehicle_id: { in: vehicleIds },
        status: { in: OPEN_PICKERL_ORDER_STATUSES },
        ...pickerlOrderMatch(tenantId),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        order_number: true,
        vehicle_id: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
      },
    });
  }

  async findOpenPickerlOrder(
    vehicleId: string,
    tenantId: string,
    siteIds: readonly string[],
  ) {
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: { in: [...siteIds] },
        vehicle_id: vehicleId,
        status: { in: OPEN_PICKERL_ORDER_STATUSES },
        ...pickerlOrderMatch(tenantId),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        order_number: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
        tasks: {
          where: { tenant_id: tenantId, is_pickerl: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true, status: true },
        },
      },
    });
    if (!order) return null;
    const task = order.tasks[0];
    return {
      id: order.id,
      order_number: order.order_number,
      site_id: order.site_id,
      site: order.site,
      scheduled_start_at: order.scheduled_start_at,
      pickerl_task_id: task?.id ?? null,
      pickerl_task_status: task?.status ?? null,
    };
  }

  async findPickerlContactLogs(tenantId: string, vehicleIds: string[]) {
    if (vehicleIds.length === 0) {
      return [];
    }
    return this.prisma.pickerlContactLog.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: vehicleIds },
      },
      orderBy: [{ contacted_at: 'desc' }, { created_at: 'desc' }],
      include: {
        actor_member: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    });
  }

  /** Every hide of the tenant with the due month and keeper it was set for (AUT-1810); the ranking matches on them. */
  async findPickerlHiddenRows(
    tenantId: string,
  ): Promise<
    { vehicleId: string; dueMonth: string | null; customerId: string | null }[]
  > {
    const rows = await this.prisma.pickerlHiddenVehicle.findMany({
      where: { tenant_id: tenantId },
      select: { vehicle_id: true, due_month: true, customer_id: true },
    });
    return rows.map((row) => ({
      vehicleId: row.vehicle_id,
      dueMonth: row.due_month,
      customerId: row.customer_id,
    }));
  }

  async findPickerlHiddenVehicles(tenantId: string, vehicleIds: string[]) {
    if (vehicleIds.length === 0) {
      return [];
    }
    return this.prisma.pickerlHiddenVehicle.findMany({
      where: { tenant_id: tenantId, vehicle_id: { in: vehicleIds } },
      include: {
        hidden_by_member: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
  }
}
