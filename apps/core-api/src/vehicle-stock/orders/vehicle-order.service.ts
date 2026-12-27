import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleOrderCustomerChangeKind,
  VehicleOrderDateKind,
  VehicleOrderSignature,
  VehicleOrderStatus,
} from '@prisma/client';
import { resolveAuditActors } from '../../audit/audit-actor.resolver.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  calendarDateInTimeZone,
  calendarYearInTimeZone,
  resolvePrefixYear,
  resolveSiteTimeZone,
} from '../../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { SiteDeactivationGuardService } from '../../site/site-deactivation-guard.service.js';
import { normalizeVehicleMakeAlias } from '../../catalog/vehicle-make-alias.util.js';
import { resolveVehicleMakeBrandId } from '../../vehicle/vehicle-make-brand.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import { customerDisplayName } from '../vehicle-reservation.js';
import type {
  ChangeVehicleOrderDateDto,
  CreateVehicleOrderDto,
  UpdateVehicleOrderDto,
  VehicleOrderDetailDto,
  VehicleOrderListDto,
  VehicleOrderListQueryDto,
  VehicleOrderOptionDto,
  VehicleOrderRowDto,
} from './vehicle-order.dto.js';
import {
  assertDepositChecked,
  assertLockedFieldsUnchanged,
  fromDay,
  isOpenVehicleOrder,
  toDay,
  vehicleOrderDateFlags,
  vehicleOrderKindWhere,
  vehicleOrderViewWhere,
} from './vehicle-order.rules.js';

type Tx = Prisma.TransactionClient;

const DEFAULT_PREFIX = 'VO-{YYYY}-';
const DEFAULT_PAGE_SIZE = 25;

const CUSTOMER_NAME = {
  select: { first_name: true, last_name: true, company_name: true },
} as const;
const ROW_INCLUDE = {
  vendor: { select: { name: true } },
  customer: CUSTOMER_NAME,
} as const;
const DETAIL_INCLUDE = {
  ...ROW_INCLUDE,
  options: { orderBy: { position: 'asc' } },
  date_changes: { orderBy: { createdAt: 'desc' } },
  documents: {
    orderBy: { version: 'desc' },
    include: { customer: CUSTOMER_NAME },
  },
  customer_changes: {
    orderBy: { createdAt: 'desc' },
    include: { customer: CUSTOMER_NAME },
  },
} as const;

type OrderRow = Prisma.VehicleOrderGetPayload<{ include: typeof ROW_INCLUDE }>;

export function changedMeanwhile(): ConflictException {
  return new ConflictException({
    code: 'VEHICLE_ORDER_CHANGED',
    message: 'The order was changed in the meantime.',
  });
}

function vendorRequired(): BadRequestException {
  return new BadRequestException({
    code: 'VEHICLE_ORDER_VENDOR_REQUIRED',
    message: 'An ordered vehicle needs a supplier.',
  });
}

/**
 * The linked brand and the key under which a supplier's order number is unique.
 * An alias and its brand name give the same key; an unknown make counts as typed.
 */
async function resolveMake(tx: Tx, tenantId: string, make: string) {
  const brandId = await resolveVehicleMakeBrandId(tx, tenantId, make);
  const brand =
    brandId === null
      ? null
      : await tx.brand.findFirst({
          where: { id: brandId, tenant_id: tenantId },
          select: { normalized_name: true },
        });
  return {
    make_brand_id: brandId,
    make_key: brand?.normalized_name || normalizeVehicleMakeAlias(make),
  };
}

/** Only the supplier's number is unique among the columns a user can set. */
async function mapSupplierNumberTaken<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException({
        code: 'VEHICLE_ORDER_SUPPLIER_NUMBER_TAKEN',
        message:
          'This supplier order number is already used for the supplier and brand.',
      });
    }
    throw error;
  }
}

/** A stock order: what is cleared when the customer's part ends. */
export const NO_CUSTOMER = {
  customer_id: null,
  agreed_price_gross: null,
  seller_employee_id: null,
  contract_date: null,
  deposit_note: null,
  signature_state: VehicleOrderSignature.NONE,
} as const;

/** Cancelled and received orders are final. */
export function assertEditable(status: VehicleOrderStatus): void {
  if (!isOpenVehicleOrder(status)) {
    throw new ConflictException({
      code: 'VEHICLE_ORDER_CLOSED',
      message: 'A cancelled or received order cannot be changed.',
    });
  }
}

async function assertVendor(
  tx: Tx,
  tenantId: string,
  vendorId: string | null | undefined,
): Promise<void> {
  if (!vendorId) return;
  const vendor = await tx.vendor.findFirst({
    where: { id: vendorId, tenant_id: tenantId },
    select: { id: true },
  });
  if (!vendor)
    throw new NotFoundException({
      code: 'VEHICLE_STOCK_VENDOR_NOT_FOUND',
      message: `Vendor ${vendorId} not found`,
    });
}

function optionRows(tenantId: string, options: VehicleOrderOptionDto[]) {
  return options.map((option, position) => ({
    tenant_id: tenantId,
    position,
    code: option.code ?? null,
    text: option.text,
    list_price_net: option.list_price_net ?? null,
  }));
}

/** Options are written flat: nested writes on tenant-scoped models are refused. */
async function writeOptions(
  tx: Tx,
  orderId: string,
  rows: ReturnType<typeof optionRows>,
): Promise<void> {
  if (rows.length === 0) return;
  await tx.vehicleOrderOption.createMany({
    data: rows.map((row) => ({ ...row, vehicle_order_id: orderId })),
  });
}

/** The next number of the tenant's series; the counter row is locked until the transaction ends. */
async function nextOrderNumber(tx: Tx, tenantId: string): Promise<string> {
  await tx.financeSettings.upsert({
    where: { tenant_id: tenantId },
    update: {},
    create: { tenant_id: tenantId, workshop_order_prefix: 'WO-{YYYY}-' },
  });
  const settings = await tx.financeSettings.update({
    where: { tenant_id: tenantId },
    data: { next_vehicle_order_number: { increment: 1 } },
    select: { next_vehicle_order_number: true, vehicle_order_prefix: true },
  });
  const prefix = resolvePrefixYear(
    settings.vehicle_order_prefix || DEFAULT_PREFIX,
    calendarYearInTimeZone(new Date()),
  );
  return `${prefix}${String(settings.next_vehicle_order_number - 1).padStart(4, '0')}`;
}

function toRow(order: OrderRow, today: string): VehicleOrderRowDto {
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    make: order.make,
    model: order.model,
    variant: order.variant,
    color: order.color,
    vendor_name: order.vendor?.name ?? null,
    supplier_order_number: order.supplier_order_number,
    customer_name: customerDisplayName(order.customer),
    promised_date: toDay(order.promised_date),
    expected_date: toDay(order.expected_date),
    ...vehicleOrderDateFlags(order, today),
  };
}

/** AUT-4544: vehicle orders without a VIN. They never create a vehicle or a ledger row. */
@Injectable()
export class VehicleOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async findAll(query: VehicleOrderListQueryDto): Promise<VehicleOrderListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const today = await this.today(tenantId, siteId);
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const contains = query.search
      ? { contains: query.search, mode: 'insensitive' as const }
      : null;
    const where: Prisma.VehicleOrderWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      AND: [
        vehicleOrderViewWhere(query.view ?? 'open', today),
        vehicleOrderKindWhere(query.kind),
        contains
          ? {
              OR: [
                { order_number: contains },
                { make: contains },
                { model: contains },
                { supplier_order_number: contains },
                { vendor: { is: { name: contains } } },
                { customer: { is: { company_name: contains } } },
                { customer: { is: { last_name: contains } } },
              ],
            }
          : {},
      ],
    };
    const [orders, total] = await Promise.all([
      this.prisma.vehicleOrder.findMany({
        where,
        include: ROW_INCLUDE,
        orderBy: [
          { expected_date: { sort: 'asc', nulls: 'last' } },
          { order_number: 'asc' },
        ],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.vehicleOrder.count({ where }),
    ]);
    return {
      data: orders.map((order) => toRow(order, today)),
      meta: { total, page, limit },
    };
  }

  /** An order that can still change and has a customer: withdrawing, reopening and signing need one. */
  async findCustomerOrder(id: string) {
    const current = await this.findOne(id);
    assertEditable(current.status);
    const customerId = current.customer_id;
    if (!customerId) {
      throw new BadRequestException({
        code: 'VEHICLE_ORDER_CUSTOMER_MISSING',
        message: 'This is a stock order; give it to a customer first.',
      });
    }
    return { current, customerId };
  }

  async findOne(id: string): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.vehicleOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
      include: DETAIL_INCLUDE,
    });
    if (!order)
      throw new NotFoundException({
        code: 'VEHICLE_ORDER_NOT_FOUND',
        message: `Vehicle order ${id} not found`,
      });
    const [today, actors] = await Promise.all([
      this.today(tenantId, order.site_id),
      resolveAuditActors(
        this.prisma,
        tenantId,
        [
          ...order.date_changes,
          ...order.documents,
          ...order.customer_changes,
        ].map((entry) => entry.actor_user_id),
      ),
    ]);
    return {
      ...toRow(order, today),
      interior: order.interior,
      model_year: order.model_year,
      inventory_role: order.inventory_role,
      list_price_net: order.list_price_net?.toFixed(2) ?? null,
      expected_purchase_price_net:
        order.expected_purchase_price_net?.toFixed(2) ?? null,
      expected_tax_basis: order.expected_tax_basis,
      vendor_id: order.vendor_id,
      cancel_reason: order.cancel_reason,
      cancelled_at: order.cancelled_at?.toISOString() ?? null,
      customer_id: order.customer_id,
      agreed_price_gross: order.agreed_price_gross?.toFixed(2) ?? null,
      seller_employee_id: order.seller_employee_id,
      contract_date: toDay(order.contract_date),
      deposit_note: order.deposit_note,
      signature_state: order.signature_state,
      documents: order.documents.map((document) => ({
        id: document.id,
        version: document.version,
        signed_on: toDay(document.signed_on) as string,
        size_bytes: document.size_bytes,
        customer_name: customerDisplayName(document.customer) as string,
        user_name: actors.get(document.actor_user_id ?? '')?.name ?? null,
        createdAt: document.createdAt.toISOString(),
      })),
      customer_changes: order.customer_changes.map((change) => ({
        id: change.id,
        kind: change.kind,
        customer_id: change.customer_id,
        customer_name: customerDisplayName(change.customer) as string,
        reason: change.reason,
        user_name: actors.get(change.actor_user_id ?? '')?.name ?? null,
        createdAt: change.createdAt.toISOString(),
      })),
      options: order.options.map((option) => ({
        id: option.id,
        code: option.code,
        text: option.text,
        list_price_net: option.list_price_net?.toFixed(2) ?? null,
      })),
      date_changes: order.date_changes.map((change) => ({
        id: change.id,
        kind: change.kind,
        old_date: toDay(change.old_date),
        new_date: toDay(change.new_date) as string,
        reason: change.reason,
        source: change.source,
        user_name: actors.get(change.actor_user_id ?? '')?.name ?? null,
        createdAt: change.createdAt.toISOString(),
      })),
    };
  }

  async create(dto: CreateVehicleOrderDto): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const { options = [], ...fields } = dto;
    const created = await mapSupplierNumberTaken(
      this.prisma.$transaction(async (tx) => {
        await this.lockSite(tx, tenantId, siteId);
        await assertVendor(tx, tenantId, fields.vendor_id);
        const order = await tx.vehicleOrder.create({
          data: {
            ...fields,
            tenant_id: tenantId,
            site_id: siteId,
            order_number: await nextOrderNumber(tx, tenantId),
            ...(await resolveMake(tx, tenantId, fields.make)),
          },
          select: { id: true },
        });
        await writeOptions(tx, order.id, optionRows(tenantId, options));
        return order;
      }),
    );
    return this.findOne(created.id);
  }

  async update(
    id: string,
    dto: UpdateVehicleOrderDto,
  ): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.findOne(id);
    assertEditable(current.status);
    if (current.status !== VehicleOrderStatus.DRAFT && dto.vendor_id === null) {
      throw vendorRequired();
    }
    const { options, ...fields } = dto;
    if (current.signature_state === VehicleOrderSignature.SIGNED) {
      assertLockedFieldsUnchanged(current, dto);
    }
    await mapSupplierNumberTaken(
      this.prisma.$transaction(async (tx) => {
        await assertVendor(tx, tenantId, fields.vendor_id);
        const result = await tx.vehicleOrder.updateMany({
          where: {
            id,
            tenant_id: tenantId,
            status: current.status,
            signature_state: current.signature_state,
          },
          data: {
            ...fields,
            ...(fields.make === undefined
              ? {}
              : await resolveMake(tx, tenantId, fields.make)),
          },
        });
        if (result.count === 0) throw changedMeanwhile();
        if (!options) return;
        await tx.vehicleOrderOption.deleteMany({
          where: { tenant_id: tenantId, vehicle_order_id: id },
        });
        await writeOptions(tx, id, optionRows(tenantId, options));
      }),
    );
    return this.findOne(id);
  }

  /** "Bestellt": the draft was sent to the supplier. */
  async markOrdered(id: string): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.findOne(id);
    if (current.status !== VehicleOrderStatus.DRAFT) throw changedMeanwhile();
    if (!current.vendor_id) throw vendorRequired();
    const result = await this.prisma.vehicleOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        status: VehicleOrderStatus.DRAFT,
        vendor_id: { not: null },
      },
      data: { status: VehicleOrderStatus.ORDERED },
    });
    if (result.count === 0) throw changedMeanwhile();
    return this.findOne(id);
  }

  async changeDate(
    id: string,
    dto: ChangeVehicleOrderDateDto,
  ): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.findOne(id);
    assertEditable(current.status);
    const column =
      dto.kind === VehicleOrderDateKind.PROMISED
        ? 'promised_date'
        : 'expected_date';
    const oldDate = current[column];
    if (oldDate === dto.date) return current;
    if (dto.kind === VehicleOrderDateKind.PROMISED && oldDate && !dto.reason) {
      throw new BadRequestException({
        code: 'VEHICLE_ORDER_DATE_REASON_REQUIRED',
        message: 'Changing the promised date needs a reason.',
      });
    }
    const previous = oldDate ? fromDay(oldDate) : null;
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          [column]: previous,
        },
        data: { [column]: fromDay(dto.date) },
      });
      if (result.count === 0) throw changedMeanwhile();
      await tx.vehicleOrderDateChange.create({
        data: {
          tenant_id: tenantId,
          vehicle_order_id: id,
          kind: dto.kind,
          old_date: previous,
          new_date: fromDay(dto.date),
          reason: dto.reason || null,
          actor_user_id: await findAuditActorId(
            tx,
            this.tenantContext,
            tenantId,
          ),
        },
      });
    });
    return this.findOne(id);
  }

  /** Cancelled at the supplier; final. It also ends the customer's part. */
  async cancel(
    id: string,
    reason: string,
    depositChecked?: boolean,
  ): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.findOne(id);
    assertEditable(current.status);
    assertDepositChecked(current.deposit_note, depositChecked);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          customer_id: current.customer_id,
        },
        data: {
          status: VehicleOrderStatus.CANCELLED,
          cancelled_at: new Date(),
          cancel_reason: reason,
          ...NO_CUSTOMER,
        },
      });
      if (result.count === 0) throw changedMeanwhile();
      if (!current.customer_id) return;
      await tx.vehicleOrderCustomerChange.create({
        data: {
          tenant_id: tenantId,
          vehicle_order_id: id,
          customer_id: current.customer_id,
          kind: VehicleOrderCustomerChangeKind.CANCELLED,
          reason,
          actor_user_id: await findAuditActorId(
            tx,
            this.tenantContext,
            tenantId,
          ),
        },
      });
    });
    return this.findOne(id);
  }

  /** A further order with the same configuration: no number, supplier number or dates of the source. */
  async copy(id: string): Promise<VehicleOrderDetailDto> {
    const source = await this.findOne(id);
    const tenantId = await this.tenantContext.getTenantId();
    const stored = await this.prisma.vehicleOrder.findFirstOrThrow({
      where: { id: source.id, tenant_id: tenantId },
      include: { options: { orderBy: { position: 'asc' } } },
    });
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockSite(tx, tenantId, stored.site_id);
      const order = await tx.vehicleOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: stored.site_id,
          order_number: await nextOrderNumber(tx, tenantId),
          make: stored.make,
          make_brand_id: stored.make_brand_id,
          make_key: stored.make_key,
          model: stored.model,
          variant: stored.variant,
          color: stored.color,
          interior: stored.interior,
          model_year: stored.model_year,
          inventory_role: stored.inventory_role,
          list_price_net: stored.list_price_net,
          expected_purchase_price_net: stored.expected_purchase_price_net,
          expected_tax_basis: stored.expected_tax_basis,
          vendor_id: stored.vendor_id,
        },
        select: { id: true },
      });
      await writeOptions(
        tx,
        order.id,
        stored.options.map((option) => ({
          tenant_id: tenantId,
          position: option.position,
          code: option.code,
          text: option.text,
          list_price_net: option.list_price_net?.toNumber() ?? null,
        })),
      );
      return order;
    });
    return this.findOne(created.id);
  }

  private async lockSite(tx: Tx, tenantId: string, siteId: string) {
    const guard = new SiteDeactivationGuardService(this.prisma);
    if (!(await guard.lockActiveSite(tx, tenantId, siteId))) {
      throw new NotFoundException({
        code: 'VEHICLE_STOCK_SITE_NOT_FOUND',
        message: `Site ${siteId} not found`,
      });
    }
  }

  async today(tenantId: string, siteId: string): Promise<string> {
    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    return calendarDateInTimeZone(new Date(), timeZone);
  }
}
