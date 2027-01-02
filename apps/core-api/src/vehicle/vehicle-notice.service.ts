import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleNoticeStatus,
  VehicleNoticeType,
  VehicleRecordSource,
  WorkshopOrderStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateVehicleCampaignDto,
  CreateVehicleNoticeDto,
  ListOpenVehicleNoticesQueryDto,
  ResolveVehicleNoticeDto,
  UpdateVehicleNoticeDto,
} from './dto/vehicle-notice.dto.js';
import {
  openNoticeScope,
  openNoticeContactFilter,
  openNoticeStateFilter,
  summarizeOpenNoticeActions,
} from './vehicle-notice-open.query.js';
import {
  followUpEntrySelectForTenant,
  toFollowUpEntryResponse,
} from '../follow-up/follow-up.mapper.js';
import { openNoticeVehicleFilter } from './vehicle-notice-search.js';
import { writeNoticeAudit } from './vehicle-notice-audit.js';
import {
  NOTICE_ORDER_SELECT,
  toNoticeResponse,
} from './vehicle-notice.mapper.js';
import {
  buildNoticeMakeOptions,
  noticeMakeKey,
} from './vehicle-notice-make-options.js';
import { dayToDate } from './vehicle-party-date.util.js';
import {
  assertCampaignCodeFree,
  toCampaignConflict,
} from './vehicle-notice-campaign.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export const VEHICLE_NOTICE_ERROR_CODES = {
  WRITE_FORBIDDEN: 'VEHICLE_NOTICE_WRITE_FORBIDDEN',
  NOT_EDITABLE: 'VEHICLE_NOTICE_NOT_EDITABLE',
  NOT_OPEN: 'VEHICLE_NOTICE_NOT_OPEN',
  ORDER_VEHICLE_MISMATCH: 'VEHICLE_NOTICE_ORDER_VEHICLE_MISMATCH',
  DISMISS_WITH_ORDER: 'VEHICLE_NOTICE_DISMISS_WITH_ORDER',
  RESOLUTION_REASON_REQUIRED: 'VEHICLE_NOTICE_RESOLUTION_REASON_REQUIRED',
} as const;

const NOTICE_WRITE_ROLES = new Set(['OWNER', 'ADMIN', 'SALES']);
const MANUAL_TYPES: VehicleNoticeType[] = [
  VehicleNoticeType.REMARK,
  VehicleNoticeType.WARNING,
];
const DEFAULT_PAGE_SIZE = 50;
// Urgency order of the open actions list. Only CAMPAIGN and RECALL are listed
// and the enum declares CAMPAIGN first, so `type desc` puts recalls on top.
// Earliest due date next (overdue ones are the earliest, no date goes last),
// then plate and code; id keeps paging stable.
const OPEN_NOTICE_URGENCY_ORDER: Prisma.VehicleNoticeOrderByWithRelationInput[] =
  [
    { type: 'desc' },
    { due_date: { sort: 'asc', nulls: 'last' } },
    { vehicle: { plate: { sort: 'asc', nulls: 'last' } } },
    { external_ref: 'asc' },
    { id: 'asc' },
  ];

/**
 * Without an order nobody can tell later why the notice was closed: the reason is mandatory then
 * and stored with the optional note. With an order, neither is kept.
 */
function resolutionReasonData(
  status: VehicleNoticeStatus,
  orderId: string | null | undefined,
  dto: ResolveVehicleNoticeDto,
) {
  const needsReason = status === VehicleNoticeStatus.DISMISSED || !orderId;
  if (!needsReason) return { resolution_reason: null, resolution_note: null };
  if (!dto.resolution_reason) {
    throw new UnprocessableEntityException({
      code: VEHICLE_NOTICE_ERROR_CODES.RESOLUTION_REASON_REQUIRED,
      message: 'Closing a notice without a workshop order needs a reason.',
    });
  }
  return {
    resolution_reason: dto.resolution_reason,
    resolution_note: dto.resolution_note || null,
  };
}

@Injectable()
export class VehicleNoticeService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(vehicleId: string, status?: VehicleNoticeStatus) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertVehicleExists(tenantId, vehicleId);
    const rows = await this.prisma.vehicleNotice.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        ...(status ? { status } : {}),
      },
      include: NOTICE_ORDER_SELECT,
      // The status enum is declared OPEN first, so ascending puts open notices on top.
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    return {
      data: rows.map(toNoticeResponse),
      open_count: rows.filter((row) => row.status === VehicleNoticeStatus.OPEN)
        .length,
    };
  }

  private openActionWhere(
    tenantId: string,
    type?: 'CAMPAIGN' | 'RECALL',
  ): Prisma.VehicleNoticeWhereInput {
    return {
      tenant_id: tenantId,
      status: VehicleNoticeStatus.OPEN,
      type: type
        ? VehicleNoticeType[type]
        : { in: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL] },
      vehicle: { decommissioned_at: null },
    };
  }

  private async openMakeSources(
    tenantId: string,
    type?: 'CAMPAIGN' | 'RECALL',
  ) {
    const rows = await this.prisma.vehicleNotice.findMany({
      where: this.openActionWhere(tenantId, type),
      select: {
        vehicle: {
          select: {
            make: true,
            make_brand_id: true,
            makeBrand: { select: { name: true } },
          },
        },
      },
    });
    return rows.map((row) => row.vehicle);
  }

  /** Makes that occur in open actions, with counts (accent/brand-insensitive). */
  async listOpenMakes() {
    const tenantId = await this.tenantContext.getTenantId();
    return {
      data: buildNoticeMakeOptions(await this.openMakeSources(tenantId)),
    };
  }

  private async openMakeFilter(
    tenantId: string,
    make: string,
    type?: 'CAMPAIGN' | 'RECALL',
  ): Promise<Prisma.VehicleWhereInput> {
    const wanted = noticeMakeKey({ make, makeBrand: null });
    const sources = await this.openMakeSources(tenantId, type);
    const group = sources.filter((source) => noticeMakeKey(source) === wanted);
    // Same grouping as the options: linked vehicles by brand, unlinked by make text.
    const brandIds = [
      ...new Set(
        group.flatMap((source) =>
          source.make_brand_id === null ? [] : [source.make_brand_id],
        ),
      ),
    ];
    const unlinkedMakes = [
      ...new Set(
        group
          .filter((source) => source.make_brand_id === null)
          .map((source) => source.make),
      ),
    ];
    return {
      OR: [
        { make_brand_id: { in: brandIds } },
        { make_brand_id: null, make: { in: unlinkedMakes } },
      ],
    };
  }

  async listOpen(
    query: ListOpenVehicleNoticesQueryDto,
    activeSiteId: string | null = null,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const vehicleFilter = openNoticeVehicleFilter({
      make: query.make
        ? await this.openMakeFilter(tenantId, query.make, query.type)
        : undefined,
      search: query.search,
      ownership: query.ownership,
      activeOnly: query.state !== 'DONE' && query.state !== 'DISMISSED',
    });
    const scope = openNoticeScope(tenantId, query, vehicleFilter);
    const where: Prisma.VehicleNoticeWhereInput = {
      ...scope,
      ...openNoticeStateFilter(query.state),
      ...openNoticeContactFilter(query.contact, tenantId, new Date()),
    };
    const [rows, total, summary] = await Promise.all([
      this.prisma.vehicleNotice.findMany({
        where,
        include: {
          ...NOTICE_ORDER_SELECT,
          follow_up_entries: {
            where: { tenant_id: tenantId, is_current: true },
            select: followUpEntrySelectForTenant(tenantId),
            take: 1,
          },
          vehicle: {
            select: {
              id: true,
              make: true,
              model: true,
              plate: true,
              vin: true,
              inventory_role: true,
              customer_id: true,
            },
          },
        },
        orderBy: OPEN_NOTICE_URGENCY_ORDER,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.vehicleNotice.count({ where }),
      summarizeOpenNoticeActions(
        this.prisma,
        // The overview ignores the selected action so the other cards stay available.
        openNoticeScope(
          tenantId,
          { ...query, action_ref: undefined },
          vehicleFilter,
        ),
        query.state,
      ),
    ]);
    const openOrders = await this.findOpenOrders(
      tenantId,
      activeSiteId,
      rows.map((row) => row.vehicle.id),
    );
    return {
      data: rows.map((row) => ({
        ...toNoticeResponse(row),
        vehicle: row.vehicle,
        open_order: openOrders.get(row.vehicle.id) ?? null,
        follow_up:
          row.follow_up_entries.map(toFollowUpEntryResponse)[0] ?? null,
      })),
      total,
      page,
      limit,
      actions: summary.actions,
      actions_total: summary.actions_total,
    };
  }

  /** Newest not yet completed order per vehicle at the active site (tenant and site scoped). */
  private async findOpenOrders(
    tenantId: string,
    siteId: string | null,
    vehicleIds: string[],
  ) {
    const result = new Map<
      string,
      { id: string; order_number: string; status: WorkshopOrderStatus }
    >();
    if (!siteId || vehicleIds.length === 0) {
      return result;
    }
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: { in: vehicleIds },
        status: {
          notIn: [
            WorkshopOrderStatus.COMPLETED,
            WorkshopOrderStatus.INVOICED,
            WorkshopOrderStatus.CANCELLED,
          ],
        },
      },
      select: { id: true, order_number: true, status: true, vehicle_id: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    for (const order of orders) {
      if (!result.has(order.vehicle_id)) {
        result.set(order.vehicle_id, {
          id: order.id,
          order_number: order.order_number,
          status: order.status,
        });
      }
    }
    return result;
  }

  async create(vehicleId: string, dto: CreateVehicleNoticeDto) {
    const userId = this.assertWriteAccess();
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertVehicleExists(tenantId, vehicleId);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.vehicleNotice.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          type: dto.type,
          title: dto.title.trim(),
          body: dto.body?.trim() || null,
          source: VehicleRecordSource.MANUAL,
          created_by_user_id: userId,
        },
        include: NOTICE_ORDER_SELECT,
      });
      await writeNoticeAudit(tx, {
        tenantId,
        noticeId: row.id,
        action: AuditLogAction.CREATE,
        after: row,
      });
      return row;
    });
    return toNoticeResponse(created);
  }

  /** A recall or campaign entered by hand. The permission is checked by the route guard. */
  async createCampaign(vehicleId: string, dto: CreateVehicleCampaignDto) {
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const tenantId = await this.tenantContext.getTenantId();
    const created = await this.prisma
      .$transaction(async (tx) => {
        await assertCampaignCodeFree(tx, tenantId, vehicleId, dto.external_ref);
        const row = await tx.vehicleNotice.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: vehicleId,
            type: dto.type,
            title: dto.title,
            external_ref: dto.external_ref,
            due_date: dayToDate(dto.due_date ?? null),
            source: VehicleRecordSource.MANUAL,
            created_by_user_id: userId,
          },
          include: NOTICE_ORDER_SELECT,
        });
        await writeNoticeAudit(tx, {
          tenantId,
          noticeId: row.id,
          action: AuditLogAction.CREATE,
          after: row,
        });
        return row;
      })
      .catch(toCampaignConflict);
    return toNoticeResponse(created);
  }

  async update(
    vehicleId: string,
    noticeId: string,
    dto: UpdateVehicleNoticeDto,
  ) {
    this.assertWriteAccess();
    const tenantId = await this.tenantContext.getTenantId();
    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await this.findNotice(tx, tenantId, vehicleId, noticeId);
      if (
        !MANUAL_TYPES.includes(before.type) ||
        before.status !== VehicleNoticeStatus.OPEN
      ) {
        throw new UnprocessableEntityException({
          code: VEHICLE_NOTICE_ERROR_CODES.NOT_EDITABLE,
          message: 'Only open remarks and warnings can be edited.',
        });
      }
      const row = await tx.vehicleNotice.update({
        where: { tenant_id_id: { tenant_id: tenantId, id: noticeId } },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.body !== undefined ? { body: dto.body?.trim() || null } : {}),
        },
        include: NOTICE_ORDER_SELECT,
      });
      await writeNoticeAudit(tx, {
        tenantId,
        noticeId: row.id,
        action: AuditLogAction.UPDATE,
        before,
        after: row,
      });
      return row;
    });
    return toNoticeResponse(updated);
  }

  async resolve(
    vehicleId: string,
    noticeId: string,
    dto: ResolveVehicleNoticeDto,
    authorizedSiteIds: string[],
  ) {
    const userId = this.assertWriteAccess();
    const tenantId = await this.tenantContext.getTenantId();
    const status =
      dto.status === 'DISMISSED'
        ? VehicleNoticeStatus.DISMISSED
        : VehicleNoticeStatus.DONE;
    if (status === VehicleNoticeStatus.DISMISSED && dto.workshop_order_id) {
      throw new UnprocessableEntityException({
        code: VEHICLE_NOTICE_ERROR_CODES.DISMISS_WITH_ORDER,
        message: 'A dismissed notice cannot link a workshop order.',
      });
    }
    const resolved = await this.prisma.$transaction(async (tx) => {
      const before = await this.findNotice(tx, tenantId, vehicleId, noticeId);
      if (before.status !== VehicleNoticeStatus.OPEN) {
        throw new ConflictException({
          code: VEHICLE_NOTICE_ERROR_CODES.NOT_OPEN,
          message: 'The notice is already resolved.',
        });
      }
      // Omitted keeps the planned order; an explicit null means "no order".
      const orderId =
        dto.workshop_order_id === undefined
          ? before.resolved_workshop_order_id
          : dto.workshop_order_id;
      const reasonData = resolutionReasonData(status, orderId, dto);
      if (orderId && status === VehicleNoticeStatus.DONE) {
        await this.assertOrderOnVehicle(
          tx,
          tenantId,
          vehicleId,
          orderId,
          authorizedSiteIds,
        );
      }
      const { count } = await tx.vehicleNotice.updateMany({
        where: {
          id: noticeId,
          tenant_id: tenantId,
          status: VehicleNoticeStatus.OPEN,
        },
        data: {
          status,
          resolved_at: new Date(),
          resolved_by_user_id: userId,
          resolved_workshop_order_id:
            status === VehicleNoticeStatus.DONE ? orderId : null,
          ...reasonData,
        },
      });
      if (count === 0) {
        throw new ConflictException({
          code: VEHICLE_NOTICE_ERROR_CODES.NOT_OPEN,
          message: 'The notice is already resolved.',
        });
      }
      const row = await this.findNotice(tx, tenantId, vehicleId, noticeId);
      await writeNoticeAudit(tx, {
        tenantId,
        noticeId: row.id,
        action: AuditLogAction.UPDATE,
        before,
        after: row,
      });
      return row;
    });
    return toNoticeResponse(resolved);
  }

  private assertWriteAccess(): string {
    const user = this.tenantContext.getAuthenticatedUser();
    if (
      !user ||
      (!NOTICE_WRITE_ROLES.has(user.role ?? '') &&
        !TenantContextStorage.isGrantedByCustomRole())
    ) {
      throw new ForbiddenException({
        code: VEHICLE_NOTICE_ERROR_CODES.WRITE_FORBIDDEN,
        message: 'Only OWNER, ADMIN, or SALES may modify vehicle notices.',
      });
    }
    return user.userId;
  }

  private async assertVehicleExists(tenantId: string, vehicleId: string) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }
  }

  private async findNotice(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
    noticeId: string,
  ) {
    const row = await tx.vehicleNotice.findFirst({
      where: { id: noticeId, tenant_id: tenantId, vehicle_id: vehicleId },
      include: NOTICE_ORDER_SELECT,
    });
    if (!row) {
      throw new NotFoundException(`Vehicle notice ${noticeId} not found`);
    }
    return row;
  }

  private async assertOrderOnVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
    orderId: string,
    authorizedSiteIds: string[],
  ) {
    const order = await tx.workshopOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: { vehicle_id: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    if (order.vehicle_id !== vehicleId) {
      throw new UnprocessableEntityException({
        code: VEHICLE_NOTICE_ERROR_CODES.ORDER_VEHICLE_MISMATCH,
        message: 'The workshop order belongs to another vehicle.',
      });
    }
  }
}
