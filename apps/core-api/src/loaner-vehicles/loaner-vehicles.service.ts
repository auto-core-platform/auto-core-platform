import { syncLoanerDamageClaim } from './loaner-claim.helpers.js';
import { freezeLoanerTerms } from './loaner-terms.helpers.js';
import {
  callerHoldsPermission,
  canReadCustomerData,
} from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import {
  hasLoanerRateInput,
  resolveLoanerAgreedRate,
} from './loaner-booking-rate.helpers.js';
import {
  buildLoanerBookingListWhere,
  encodeLoanerBookingCursor,
  type LoanerBookingListFilters,
} from './loaner-booking-list.helpers.js';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CostBearer,
  LoanerBookingStatus,
  LoanerVehicle,
  LoanerVehicleStatus,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  buildLoanerFeeLineItemData,
  loadLoanerFeeVatRate,
  LOANER_FEE_DESCRIPTION,
} from '../workshop/workshop-loaner-fee.helpers.js';
import { assertSplitInvoicingAllowedFor } from '../workshop/workshop-cost-bearer.helpers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { CreateLoanerBookingDto } from './dto/loaner-booking.dto.js';
import type {
  HandOverLoanerBookingDto,
  RecordLoanerContactDto,
  ReturnLoanerBookingDto,
  CorrectLoanerReturnDto,
  UpdateLoanerBookingDto,
} from './dto/loaner-booking.dto.js';
import type {
  CreateLoanerVehicleDto,
  ListLoanerVehiclesQueryDto,
  LoanerAvailabilityQueryDto,
  UpdateLoanerVehicleDto,
} from './dto/loaner-vehicle.dto.js';
import {
  assertLoanerTimeFree,
  assertLoanerTimeReason,
  boundLoanerReturnTime,
  resolveLoanerActualTime,
} from './loaner-actual-time.helpers.js';
import { getLoanerNow } from './loaner-clock.js';
import { findOrCreateStorageFeeTask } from '../tyre-storage/tyre-storage-fee.helpers.js';
import { fleetListHolderFilter } from './loaner-fleet-holder.js';
import {
  buildLoanerDriverRows,
  loanerAbroadColumns,
} from './loaner-drivers.js';
import {
  assertLoanerPickerlValidAt,
  loanerPickerlVehicleSelect,
} from './loaner-pickerl.js';
import { lockVehicleForPartyWrite } from '../vehicle/vehicle-party.writer.js';
import {
  findLoanerDamagePhoto,
  listLoanerBookingDamages,
  listLoanerVehicleDamages,
  recordLoanerDamages,
} from './loaner-damage.helpers.js';
import { ACTIVE_LOANER_BOOKING_STATUSES } from './loaner.constants.js';
import { isEarlyLoanerHandover } from './loaner-early-handover.helpers.js';
import {
  assertLoanerHandOverEndGiven,
  assertLongLoanerPeriodConfirmed,
} from './loaner-period.rules.js';
import {
  assertHandOverOdometerPlausible,
  assertReturnOdometerPlausible,
  findLoanerLastOdometer,
} from './loaner-odometer.helpers.js';
import {
  applyLoanerReturnCorrection,
  resolveCorrectedTimes,
} from './loaner-return-correction.helpers.js';
import { advanceVehicleMileage } from '../workshop/workshop-odometer.helpers.js';
import {
  computeLoanerReturnCost,
  resolveLoanerFeeLineAmount,
} from './loaner-return-cost.helpers.js';
import {
  loanerAlreadyReturnedException,
  loanerFeeReasonRequiredException,
  loanerCorrectionReasonRequiredException,
  loanerReturnNotCorrectableException,
  loanerFleetDeleteBlockedException,
  loanerForbiddenWriteException,
  loanerFleetNotBookableException,
  loanerInvalidHandoverStateException,
  loanerNoShowTooEarlyException,
  loanerOdometerInInvalidException,
  type LoanerOverlapPeriod,
  loanerOrderCustomerMismatchException,
  loanerOrderNotOpenException,
  loanerOverlapException,
  loanerEarlyHandoverConfirmRequiredException,
  loanerReturnBeforeHandoverException,
  loanerVehicleAlreadyInFleetException,
  loanerVehicleCustomerOwnedException,
  loanerVehicleOnLoanException,
  loanerVehicleOverdueException,
  loanerPeriodEndInPastException,
} from './loaner.errors.js';
import { recordLoanerContact } from './loaner-contact.helpers.js';
import { resolveLoanerVehicleStatus } from './loaner-vehicle-status.helpers.js';
import {
  assertNoOpenOrder,
  findLoanerOpenOrderPeriods,
  findLoanerOpenOrders,
  openOrderNumberIn,
} from './loaner-open-order.helpers.js';
import {
  isWorkshopOrderBilled,
  loanerCustomerSharePct,
  LOANER_ORDER_CLOSED_FOR_BILLING,
  LOANER_ORDER_CLOSED_FOR_NEW_LOAN,
  toLoanerFeeColumns,
} from './loaner-fee.helpers.js';
import {
  createLoanerCharges,
  loadLoanerChargeSettings,
  prepareLoanerCharges,
} from './loaner-charge.helpers.js';
import { LOANER_CHARGE_KINDS } from './loaner-charge.rules.js';
import {
  mapLoanerBooking,
  mapLoanerVehicle,
  type LoanerBookingResponse,
} from './loaner.mapper.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';

function loanerVehicleInclude(tenantId: string) {
  return {
    vehicle: {
      select: {
        id: true,
        make: true,
        model: true,
        year: true,
        plate: true,
        vin: true,
        customer_id: true,
        ...loanerPickerlVehicleSelect(tenantId),
      },
    },
  };
}

const LOANER_BOOKING_INCLUDE = {
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      phone: true,
    },
  },
  loaner_vehicle: {
    select: {
      id: true,
      display_name: true,
      site_id: true,
      vehicle_id: true,
      vehicle: {
        select: {
          id: true,
          make: true,
          model: true,
          year: true,
          plate: true,
          vin: true,
        },
      },
    },
  },
  // Relation is keyed on (tenant_id, workshop_order_id), so it stays tenant-scoped.
  workshop_order: {
    select: { id: true, order_number: true },
  },
} as const;

const toDateColumn = (day: string | null | undefined) =>
  day ? new Date(`${day}T00:00:00.000Z`) : day;

/**
 * Read variants of the includes: customer contact, rates, insurance note and legal entity are fetched only with
 * `customer.read` (defense in depth next to the mapper projection, AUT-2493). The flag is typed `boolean`.
 */
function bookingListInclude(canReadCustomer: boolean) {
  return {
    ...LOANER_BOOKING_INCLUDE,
    customer: {
      select: {
        ...LOANER_BOOKING_INCLUDE.customer.select,
        phone: canReadCustomer,
      },
    },
  };
}

function bookingDetailInclude(
  tenantId: string,
  canReadCustomer: boolean,
  canReadDrivers: boolean,
) {
  const detail = LOANER_BOOKING_DETAIL_INCLUDE;
  return {
    ...detail,
    drivers: canReadDrivers ? { orderBy: { position: 'asc' as const } } : false,
    customer: {
      select: {
        ...detail.customer.select,
        phone: canReadCustomer,
        address_street: canReadCustomer,
        address_zip: canReadCustomer,
        address_city: canReadCustomer,
        address_country: canReadCustomer,
      },
    },
    loaner_vehicle: {
      select: {
        ...detail.loaner_vehicle.select,
        daily_rate_cents: canReadCustomer,
        insurance_note: canReadCustomer,
        vehicle: {
          select: {
            ...detail.loaner_vehicle.select.vehicle.select,
            ...loanerPickerlVehicleSelect(tenantId),
          },
        },
      },
    },
  };
}

/** Protocol/print detail (AUT-2010): customer contact, vehicle ids, operator header, checker. Only for getBooking. */
const LOANER_BOOKING_DETAIL_INCLUDE = {
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      phone: true,
      address_street: true,
      address_zip: true,
      address_city: true,
      address_country: true,
    },
  },
  workshop_order: { select: { id: true, order_number: true } },
  licence_checked_by: { select: { id: true, name: true } },
  loaner_vehicle: {
    select: {
      id: true,
      display_name: true,
      site_id: true,
      daily_rate_cents: true,
      insurance_note: true,
      vehicle: {
        select: {
          id: true,
          make: true,
          model: true,
          year: true,
          plate: true,
          vin: true,
        },
      },
      site: {
        select: {
          legal_entity: {
            select: {
              name: true,
              address_street: true,
              address_line2: true,
              address_zip: true,
              address_city: true,
              phone: true,
              email: true,
              vat_id: true,
            },
          },
        },
      },
    },
  },
} as const;

@Injectable()
export class LoanerVehiclesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /** Rates are commercial data: setting one needs `customer.read` like seeing it. */
  private async assertRateInputAllowed(
    dto: CreateLoanerBookingDto | UpdateLoanerBookingDto,
  ): Promise<void> {
    if (hasLoanerRateInput(dto) && !(await this.canReadCustomer())) {
      throw loanerForbiddenWriteException();
    }
  }

  private canReadCustomer(): Promise<boolean> {
    return canReadCustomerData(this.tenantContext, this.permissionResolver);
  }

  async listFleet(query: ListLoanerVehiclesQueryDto) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const rows = await this.prisma.loanerVehicle.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...(query.includeInactive
          ? {}
          : { active: true, ...fleetListHolderFilter(tenantId) }),
      },
      include: loanerVehicleInclude(tenantId),
      orderBy: [{ display_name: 'asc' }],
    });

    const now = getLoanerNow();
    const periods = await findLoanerOpenOrderPeriods(
      this.prisma,
      tenantId,
      rows.map((row) => row.vehicle_id),
      now,
    );
    const rightNow = { from: now, to: new Date(now.getTime() + 1) };
    const canReadCustomer = await this.canReadCustomer();
    return {
      data: rows.map((row) => ({
        ...mapLoanerVehicle(row, canReadCustomer),
        openOrderNumber: openOrderNumberIn(
          periods.get(row.vehicle_id),
          rightNow,
        ),
        openOrderPeriods: periods.get(row.vehicle_id),
      })),
    };
  }

  async getFleetVehicle(id: string) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const row = await this.findFleetVehicleOrThrow(tenantId, siteId, id);
    return mapLoanerVehicle(row, await this.canReadCustomer());
  }

  async createFleetVehicle(dto: CreateLoanerVehicleDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    await this.assertVehicleFleetEligible(tenantId, dto.vehicleId);
    await this.assertVehicleNotInFleet(tenantId, siteId, dto.vehicleId);

    try {
      const created = await this.prisma.loanerVehicle.create({
        data: {
          site_id: siteId,
          vehicle_id: dto.vehicleId,
          display_name: dto.displayName.trim(),
          status: dto.status ?? LoanerVehicleStatus.AVAILABLE,
          daily_rate_cents: dto.dailyRateCents,
          insurance_note: dto.insuranceNote,
          insurance_valid_until: toDateColumn(dto.insuranceValidUntil),
          active: dto.active ?? true,
        } as Prisma.LoanerVehicleUncheckedCreateInput,
        include: loanerVehicleInclude(tenantId),
      });
      return mapLoanerVehicle(created, await this.canReadCustomer());
    } catch (error) {
      await this.rethrowFleetDuplicateIfNeeded(
        error,
        tenantId,
        siteId,
        dto.vehicleId,
      );
      this.rethrowLoanerConstraintIfNeeded(error);
      throw error;
    }
  }

  private findFleetRowByVehicle(
    tenantId: string,
    siteId: string,
    vehicleId: string,
  ) {
    return this.prisma.loanerVehicle.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, vehicle_id: vehicleId },
      select: { display_name: true },
    });
  }

  private async assertVehicleNotInFleet(
    tenantId: string,
    siteId: string,
    vehicleId: string,
  ) {
    const existing = await this.findFleetRowByVehicle(
      tenantId,
      siteId,
      vehicleId,
    );
    if (existing) {
      throw loanerVehicleAlreadyInFleetException(existing.display_name);
    }
  }

  /** A concurrent insert can still hit the unique key; it never leaves as generic PRISMA_P2002. */
  private async rethrowFleetDuplicateIfNeeded(
    error: unknown,
    tenantId: string,
    siteId: string,
    vehicleId: string,
  ) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await this.findFleetRowByVehicle(
        tenantId,
        siteId,
        vehicleId,
      );
      throw loanerVehicleAlreadyInFleetException(existing?.display_name ?? '');
    }
  }

  async updateFleetVehicle(id: string, dto: UpdateLoanerVehicleDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.findFleetVehicleOrThrow(tenantId, siteId, id);

    const updated = await this.prisma.loanerVehicle.update({
      where: { tenant_id_id: { tenant_id: tenantId, id } },
      data: {
        ...(dto.displayName !== undefined && {
          display_name: dto.displayName.trim(),
        }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.dailyRateCents !== undefined && {
          daily_rate_cents: dto.dailyRateCents,
        }),
        ...(dto.insuranceNote !== undefined && {
          insurance_note: dto.insuranceNote,
        }),
        ...(dto.tankLiters !== undefined && { tank_liters: dto.tankLiters }),
        ...(dto.insuranceValidUntil !== undefined && {
          insurance_valid_until: toDateColumn(dto.insuranceValidUntil),
        }),
        ...(dto.active !== undefined && { active: dto.active }),
        ...(dto.prepareAfterReturn !== undefined && {
          prepare_after_return: dto.prepareAfterReturn,
        }),
      },
      include: loanerVehicleInclude(tenantId),
    });
    return mapLoanerVehicle(updated, await this.canReadCustomer());
  }

  async deleteFleetVehicle(id: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.findFleetVehicleOrThrow(tenantId, siteId, id);

    const bookingHistory = await this.prisma.loanerBooking.count({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: id,
      },
    });
    if (bookingHistory > 0) {
      throw loanerFleetDeleteBlockedException();
    }

    await this.prisma.loanerVehicle.delete({
      where: { tenant_id_id: { tenant_id: tenantId, id } },
    });
    return { id, deleted: true };
  }

  async getAvailability(query: LoanerAvailabilityQueryDto) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const from = this.parseDate(query.from, 'from');
    const to = this.parseDate(query.to, 'to');
    if (from >= to) {
      throw new BadRequestException('`to` must be after `from`.');
    }
    const asOf = query.asOf
      ? this.parseDate(query.asOf, 'asOf')
      : getLoanerNow();

    const vehicles = await this.prisma.loanerVehicle.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        active: true,
        status: { not: LoanerVehicleStatus.RETIRED },
        vehicle: { is: { customer_id: null } },
      },
      include: loanerVehicleInclude(tenantId),
      orderBy: [{ display_name: 'asc' }],
    });

    const vehicleIds = vehicles.map((vehicle) => vehicle.id);
    const handedOver = await this.prisma.loanerBooking.findMany({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: { in: vehicleIds },
        status: LoanerBookingStatus.HANDED_OVER,
        planned_from: { lt: to },
        OR: [{ planned_to: { gt: from } }, { planned_to: { lte: asOf } }],
      },
      select: { loaner_vehicle_id: true },
    });

    const overlappingReserved = await this.prisma.loanerBooking.findMany({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: { in: vehicleIds },
        status: LoanerBookingStatus.RESERVED,
        planned_from: { lt: to },
        planned_to: { gt: from },
      },
      select: { loaner_vehicle_id: true },
    });

    const blockedIds = new Set([
      ...handedOver.map((booking) => booking.loaner_vehicle_id),
      ...overlappingReserved.map((booking) => booking.loaner_vehicle_id),
    ]);

    const openOrders = await findLoanerOpenOrders(
      this.prisma,
      tenantId,
      vehicles.map((vehicle) => vehicle.vehicle_id),
      { from, to, asOf },
    );

    const canReadCustomer = await this.canReadCustomer();
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      asOf: asOf.toISOString(),
      data: vehicles.map((vehicle) => ({
        vehicle: mapLoanerVehicle(vehicle, canReadCustomer),
        available:
          !blockedIds.has(vehicle.id) &&
          !openOrders.has(vehicle.vehicle_id) &&
          vehicle.status !== LoanerVehicleStatus.MAINTENANCE,
        openOrderNumber: openOrders.get(vehicle.vehicle_id),
      })),
    };
  }

  async listBookings(filters: LoanerBookingListFilters = {}) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const limit = filters.limit;
    const canReadCustomer = await this.canReadCustomer();
    const rows = await this.prisma.loanerBooking.findMany({
      where: buildLoanerBookingListWhere(
        tenantId,
        siteId,
        filters,
        getLoanerNow(),
      ),
      include: bookingListInclude(canReadCustomer),
      orderBy: [{ planned_from: 'desc' }, { id: 'desc' }],
      ...(limit ? { take: limit + 1 } : {}),
    });

    const page = limit ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      data: page.map((row) => mapLoanerBooking(row, canReadCustomer)),
      nextCursor:
        limit && rows.length > limit && last
          ? encodeLoanerBookingCursor(last)
          : null,
    };
  }

  async getBooking(id: string) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const canReadCustomer = await this.canReadCustomer();
    // Licence data is only for who may edit loaner bookings (AUT-3990).
    const canReadDrivers =
      canReadCustomer &&
      (await callerHoldsPermission(
        this.tenantContext,
        this.permissionResolver,
        'loaner.booking.update',
      ));
    const row = await this.findBookingOrThrow(
      tenantId,
      siteId,
      id,
      bookingDetailInclude(tenantId, canReadCustomer, canReadDrivers),
    );
    return mapLoanerBooking(row, canReadCustomer, canReadDrivers);
  }

  async getBookingDamages(id: string) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const booking = await this.findBookingOrThrow(tenantId, siteId, id);
    return listLoanerBookingDamages(this.prisma, tenantId, booking);
  }

  async createBooking(dto: CreateLoanerBookingDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const plannedFrom = this.parseDate(dto.plannedFrom, 'plannedFrom');
    const plannedTo = this.parseDate(dto.plannedTo, 'plannedTo');
    this.assertPlannedRange(plannedFrom, plannedTo);
    this.assertPlannedEndNotPast(plannedTo);
    assertLongLoanerPeriodConfirmed(
      { from: plannedFrom, to: plannedTo },
      null,
      dto.confirmLongPeriod,
    );

    const fleetVehicle = await this.findFleetVehicleOrThrow(
      tenantId,
      siteId,
      dto.loanerVehicleId,
    );
    this.assertFleetBookable(fleetVehicle);
    await this.assertNotOverdueOnLoan(
      this.prisma,
      tenantId,
      siteId,
      dto.loanerVehicleId,
    );
    await assertNoOpenOrder(this.prisma, tenantId, fleetVehicle.vehicle_id, {
      from: plannedFrom,
      to: plannedTo,
      asOf: getLoanerNow(),
    });
    await this.assertCustomerInTenant(tenantId, dto.customerId);
    if (dto.workshopOrderId) {
      await this.assertWorkshopOrderInSite(
        tenantId,
        siteId,
        dto.workshopOrderId,
        dto.customerId,
      );
    }

    await this.assertRateInputAllowed(dto);
    const rate = resolveLoanerAgreedRate(dto, {
      agreed_daily_rate_cents: fleetVehicle.daily_rate_cents,
      daily_rate_reason: null,
    });

    const authUser = this.tenantContext.getAuthenticatedUser();
    const createdByUserId = authUser?.userId
      ? await this.resolveInternalUserId(authUser.userId, tenantId)
      : null;

    try {
      const created = await this.prisma.loanerBooking.create({
        data: {
          loaner_vehicle_id: dto.loanerVehicleId,
          customer_id: dto.customerId,
          workshop_order_id: dto.workshopOrderId,
          planned_from: plannedFrom,
          planned_to: plannedTo,
          notes: dto.notes,
          ...rate,
          created_by_user_id: createdByUserId,
        } as Prisma.LoanerBookingUncheckedCreateInput,
        include: LOANER_BOOKING_INCLUDE,
      });
      return mapLoanerBooking(created, await this.canReadCustomer());
    } catch (error) {
      this.rethrowLoanerBookingCreateError(
        error,
        await this.resolveOverlapPeriod(error, this.prisma, {
          tenantId,
          vehicleId: dto.loanerVehicleId,
          from: plannedFrom,
          to: plannedTo,
        }),
      );
      throw error;
    }
  }

  /** Reserved booking linked to a workshop order inside an existing transaction. */
  async createReservedBookingInTransaction(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      siteId: string;
      loanerVehicleId: string;
      customerId: string;
      workshopOrderId: string;
      plannedFrom: string;
      plannedTo: string;
      notes?: string;
    },
  ): Promise<{ id: string }> {
    const plannedFrom = this.parseDate(input.plannedFrom, 'plannedFrom');
    const plannedTo = this.parseDate(input.plannedTo, 'plannedTo');
    this.assertPlannedRange(plannedFrom, plannedTo);
    this.assertPlannedEndNotPast(plannedTo);

    const fleetVehicle = await tx.loanerVehicle.findFirst({
      where: {
        tenant_id: input.tenantId,
        site_id: input.siteId,
        id: input.loanerVehicleId,
      },
      include: { vehicle: { select: { customer_id: true } } },
    });
    if (!fleetVehicle) {
      throw new NotFoundException(
        `Loaner vehicle ${input.loanerVehicleId} not found`,
      );
    }
    this.assertFleetBookable(fleetVehicle);
    await this.assertNotOverdueOnLoan(
      tx,
      input.tenantId,
      input.siteId,
      input.loanerVehicleId,
    );
    await assertNoOpenOrder(tx, input.tenantId, fleetVehicle.vehicle_id, {
      from: plannedFrom,
      to: plannedTo,
      asOf: getLoanerNow(),
    });

    const customer = await tx.customer.findFirst({
      where: { tenant_id: input.tenantId, id: input.customerId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException(`Customer ${input.customerId} not found`);
    }

    const order = await tx.workshopOrder.findFirst({
      where: {
        tenant_id: input.tenantId,
        id: input.workshopOrderId,
        site_id: input.siteId,
      },
      select: { id: true, customer_id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException(
        `Workshop order ${input.workshopOrderId} not found`,
      );
    }
    this.assertOrderMatchesBooking(order, input.customerId);

    const authUser = this.tenantContext.getAuthenticatedUser();
    const createdByUserId = authUser?.userId
      ? await this.resolveInternalUserId(authUser.userId, input.tenantId)
      : null;

    // The transaction is aborted after a constraint error, so look up the conflicting period up front.
    const conflict = await this.findOverlappingPeriod(tx, {
      tenantId: input.tenantId,
      vehicleId: input.loanerVehicleId,
      from: plannedFrom,
      to: plannedTo,
    });
    if (conflict) {
      throw loanerOverlapException(conflict);
    }

    try {
      const created = await tx.loanerBooking.create({
        data: {
          loaner_vehicle_id: input.loanerVehicleId,
          customer_id: input.customerId,
          workshop_order_id: input.workshopOrderId,
          planned_from: plannedFrom,
          planned_to: plannedTo,
          notes: input.notes,
          agreed_daily_rate_cents: fleetVehicle.daily_rate_cents,
          created_by_user_id: createdByUserId,
        } as Prisma.LoanerBookingUncheckedCreateInput,
        select: { id: true },
      });
      return created;
    } catch (error) {
      // A race past the pre-check cannot be looked up in the aborted transaction.
      this.rethrowLoanerBookingCreateError(error, {
        from: plannedFrom,
        to: plannedTo,
      });
      throw error;
    }
  }

  /** Same "occupied" rule as getAvailability: an overdue handed-over loan blocks the vehicle until return. */
  private async assertNotOverdueOnLoan(
    client: Pick<Prisma.TransactionClient, 'loanerBooking'>,
    tenantId: string,
    siteId: string,
    loanerVehicleId: string,
    excludeBookingId?: string,
  ): Promise<void> {
    const overdue = await client.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        loaner_vehicle: { site_id: siteId },
        ...(excludeBookingId && { id: { not: excludeBookingId } }),
        status: LoanerBookingStatus.HANDED_OVER,
        planned_to: { lte: getLoanerNow() },
      },
      select: { id: true },
    });
    if (overdue) {
      throw loanerVehicleOverdueException();
    }
  }

  async updateBooking(id: string, dto: UpdateLoanerBookingDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    await this.assertRateInputAllowed(dto);

    const existing = await this.findBookingOrThrow(tenantId, siteId, id);
    const extendingHandedOver =
      existing.status === LoanerBookingStatus.HANDED_OVER;
    if (extendingHandedOver) {
      this.assertOnlyPlannedToChange(dto);
    }

    const plannedFrom = dto.plannedFrom
      ? this.parseDate(dto.plannedFrom, 'plannedFrom')
      : existing.planned_from;
    const plannedTo = dto.plannedTo
      ? this.parseDate(dto.plannedTo, 'plannedTo')
      : existing.planned_to;
    this.assertPlannedRange(plannedFrom, plannedTo);
    if (dto.plannedFrom !== undefined || dto.plannedTo !== undefined) {
      this.assertPlannedEndNotPast(plannedTo);
      assertLongLoanerPeriodConfirmed(
        { from: plannedFrom, to: plannedTo },
        { from: existing.planned_from, to: existing.planned_to },
        dto.confirmLongPeriod,
      );
    }
    if (extendingHandedOver) {
      await this.assertExtensionFree(tenantId, siteId, existing, dto);
    }

    if (dto.plannedFrom !== undefined || dto.plannedTo !== undefined) {
      await this.assertNotOverdueOnLoan(
        this.prisma,
        tenantId,
        siteId,
        existing.loaner_vehicle_id,
        existing.id,
      );
      const fleetVehicle = await this.findFleetVehicleOrThrow(
        tenantId,
        siteId,
        existing.loaner_vehicle_id,
      );
      await assertNoOpenOrder(this.prisma, tenantId, fleetVehicle.vehicle_id, {
        from: plannedFrom,
        to: plannedTo,
        asOf: getLoanerNow(),
      });
    }
    if (dto.customerId) {
      await this.assertCustomerInTenant(tenantId, dto.customerId);
    }
    await this.assertUpdatedOrderLink(tenantId, siteId, existing, dto);
    const rate = hasLoanerRateInput(dto)
      ? resolveLoanerAgreedRate(dto, existing)
      : undefined;

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const result = await tx.loanerBooking.updateMany({
          where: {
            tenant_id: tenantId,
            id,
            status: extendingHandedOver
              ? LoanerBookingStatus.HANDED_OVER
              : LoanerBookingStatus.RESERVED,
            loaner_vehicle: { site_id: siteId },
          },
          data: {
            ...(dto.plannedFrom !== undefined && { planned_from: plannedFrom }),
            ...(dto.plannedTo !== undefined && { planned_to: plannedTo }),
            ...(dto.customerId !== undefined && {
              customer_id: dto.customerId,
            }),
            ...(dto.workshopOrderId !== undefined && {
              workshop_order_id: dto.workshopOrderId,
            }),
            ...(dto.notes !== undefined && { notes: dto.notes }),
            ...rate,
          },
        });
        if (result.count === 0) {
          const current = await tx.loanerBooking.findFirst({
            where: { tenant_id: tenantId, id },
            select: { status: true },
          });
          if (!current) {
            throw new NotFoundException(`Loaner booking ${id} not found`);
          }
          throw loanerInvalidHandoverStateException(
            'Only reserved bookings can be updated.',
          );
        }

        return tx.loanerBooking.findFirstOrThrow({
          where: { tenant_id: tenantId, id },
          include: LOANER_BOOKING_INCLUDE,
        });
      });
      return mapLoanerBooking(updated, await this.canReadCustomer());
    } catch (error) {
      this.rethrowLoanerConstraintIfNeeded(
        error,
        this.isLoanerOverlapError(error)
          ? await this.resolveOverlapPeriod(error, this.prisma, {
              tenantId,
              vehicleId: existing.loaner_vehicle_id,
              from: plannedFrom,
              to: plannedTo,
              excludeBookingId: id,
            })
          : undefined,
      );
      throw error;
    }
  }

  async cancelBooking(id: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.loanerBooking.updateMany({
        where: {
          tenant_id: tenantId,
          id,
          status: LoanerBookingStatus.RESERVED,
          loaner_vehicle: { site_id: siteId },
        },
        data: { status: LoanerBookingStatus.CANCELLED },
      });
      if (result.count === 0) {
        await this.assertCancelAllowed(tenantId, siteId, id);
      }

      const booking = await tx.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id },
        include: LOANER_BOOKING_INCLUDE,
      });
      await this.syncLoanerVehicleStatus(
        tx,
        tenantId,
        siteId,
        booking.loaner_vehicle_id,
      );
      return booking;
    });

    return mapLoanerBooking(updated, await this.canReadCustomer());
  }

  async recordContact(id: string, dto: RecordLoanerContactDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const recorded = await recordLoanerContact(this.prisma, {
      tenantId,
      siteId,
      bookingId: id,
      firebaseUid: this.tenantContext.getAuthenticatedUser()?.userId,
      note: dto.note,
    });
    const booking = await this.findBookingOrThrow(tenantId, siteId, id);
    if (!recorded) {
      throw loanerInvalidHandoverStateException(
        'Only reserved or handed-over loans take a contact note.',
      );
    }
    return mapLoanerBooking(booking, await this.canReadCustomer());
  }

  async markNoShow(id: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const now = getLoanerNow();
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.loanerBooking.updateMany({
        where: {
          tenant_id: tenantId,
          id,
          status: LoanerBookingStatus.RESERVED,
          // Same rule as the not-picked-up list: the planned pickup has passed.
          planned_from: { lt: now },
          loaner_vehicle: { site_id: siteId },
        },
        data: { status: LoanerBookingStatus.NO_SHOW },
      });
      if (result.count === 0) {
        const existing = await this.findBookingOrThrow(tenantId, siteId, id);
        if (
          existing.status === LoanerBookingStatus.RETURNED ||
          existing.status === LoanerBookingStatus.CANCELLED ||
          existing.status === LoanerBookingStatus.NO_SHOW
        ) {
          throw loanerAlreadyReturnedException();
        }
        if (existing.status === LoanerBookingStatus.RESERVED) {
          throw loanerNoShowTooEarlyException();
        }
        throw loanerInvalidHandoverStateException(
          'Only reserved bookings can be marked as no-show.',
        );
      }

      const booking = await tx.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id },
        include: LOANER_BOOKING_INCLUDE,
      });
      await this.syncLoanerVehicleStatus(
        tx,
        tenantId,
        siteId,
        booking.loaner_vehicle_id,
      );
      return booking;
    });

    return mapLoanerBooking(updated, await this.canReadCustomer());
  }

  async getLastOdometer(id: string) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const fleetVehicle = await this.findFleetVehicleOrThrow(
      tenantId,
      siteId,
      id,
    );
    return findLoanerLastOdometer(
      this.prisma,
      tenantId,
      fleetVehicle.id,
      fleetVehicle.vehicle_id,
    );
  }

  async handOverBooking(id: string, dto: HandOverLoanerBookingDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const existing = await this.findBookingOrThrow(tenantId, siteId, id);
    if (!dto.driverLicenceChecked) {
      throw loanerInvalidHandoverStateException(
        'Driver licence must be checked before handover.',
      );
    }
    const licenceCheckedById = await this.resolveLicenceChecker(
      tenantId,
      dto.licenceCheckedById,
    );

    const fleetVehicle = await this.findFleetVehicleOrThrow(
      tenantId,
      siteId,
      existing.loaner_vehicle_id,
    );
    this.assertFleetBookable(fleetVehicle);
    if (fleetVehicle.status === LoanerVehicleStatus.PREPARATION) {
      throw loanerFleetNotBookableException(
        'This loaner vehicle is still being prepared and cannot be handed over yet.',
      );
    }
    const last = await findLoanerLastOdometer(
      this.prisma,
      tenantId,
      fleetVehicle.id,
      fleetVehicle.vehicle_id,
    );
    assertHandOverOdometerPlausible(
      dto.odometerOut,
      last.odometer,
      dto.confirmOdometerJump,
    );

    const now = getLoanerNow();
    const handedOverAt = resolveLoanerActualTime(dto.handedOverAt, now);
    assertLoanerTimeReason(handedOverAt, now, dto.timeReason);
    assertLoanerPickerlValidAt(fleetVehicle.vehicle, handedOverAt);
    const drivers = buildLoanerDriverRows(dto.drivers, handedOverAt);
    const abroad = loanerAbroadColumns(dto);
    const enteredById = await this.resolveActorUserId(tenantId);
    const early = isEarlyLoanerHandover(existing.planned_from, now);
    if (early && !dto.confirmEarlyHandover) {
      throw loanerEarlyHandoverConfirmRequiredException(existing.planned_from);
    }
    const newPlannedTo = this.resolveHandOverEnd(dto, existing, handedOverAt);
    const plannedTo = newPlannedTo ?? existing.planned_to;
    // The car leaves now: an open order running now or within the loan keeps it here.
    await assertNoOpenOrder(this.prisma, tenantId, fleetVehicle.vehicle_id, {
      from: now,
      to: new Date(Math.max(plannedTo.getTime(), now.getTime() + 1)),
      asOf: now,
    });
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.lockAndAssertStillHouseVehicle(
          tx,
          tenantId,
          fleetVehicle.vehicle_id,
        );
        const start = dto.handedOverAt
          ? await assertLoanerTimeFree(tx, {
              tenantId,
              loanerVehicleId: existing.loaner_vehicle_id,
              bookingId: id,
              from: handedOverAt,
              to: null,
            })
          : handedOverAt;
        if (early || newPlannedTo) {
          const conflict = await this.findOverlappingPeriod(tx, {
            tenantId,
            vehicleId: existing.loaner_vehicle_id,
            from: start,
            to: plannedTo,
            excludeBookingId: id,
          });
          if (conflict) {
            throw loanerOverlapException(conflict);
          }
        }
        const result = await tx.loanerBooking.updateMany({
          where: {
            tenant_id: tenantId,
            id,
            status: LoanerBookingStatus.RESERVED,
            loaner_vehicle: { site_id: siteId },
          },
          data: {
            status: LoanerBookingStatus.HANDED_OVER,
            handed_over_at: start,
            handover_entered_at: now,
            handover_entered_by_user_id: enteredById,
            handover_time_reason: dto.timeReason ?? null,
            ...(early && { planned_from: start }),
            ...(newPlannedTo && { planned_to: newPlannedTo }),
            odometer_out: dto.odometerOut,
            fuel_out: dto.fuelOut,
            driver_licence_checked: true,
            licence_checked_by_id: licenceCheckedById,
            ...abroad,
            damage_notes_out: dto.damageNotesOut ?? null,
          },
        });
        if (result.count === 0) {
          const current = await tx.loanerBooking.findFirst({
            where: { tenant_id: tenantId, id },
            select: { status: true },
          });
          if (!current) {
            throw new NotFoundException(`Loaner booking ${id} not found`);
          }
          if (
            current.status === LoanerBookingStatus.RETURNED ||
            current.status === LoanerBookingStatus.CANCELLED ||
            current.status === LoanerBookingStatus.NO_SHOW
          ) {
            throw loanerAlreadyReturnedException();
          }
          throw loanerInvalidHandoverStateException();
        }

        await tx.loanerBookingDriver.createMany({
          data: drivers.map((driver) => ({
            ...driver,
            tenant_id: tenantId,
            booking_id: id,
          })),
        });

        await freezeLoanerTerms(tx, tenantId, id);
        const booking = await tx.loanerBooking.findFirstOrThrow({
          where: { tenant_id: tenantId, id },
          include: LOANER_BOOKING_INCLUDE,
        });
        await recordLoanerDamages(tx, {
          tenantId,
          loanerVehicleId: booking.loaner_vehicle_id,
          bookingId: id,
          phase: 'HANDOVER',
          damages: dto.newDamages,
        });
        await this.syncLoanerVehicleStatus(
          tx,
          tenantId,
          siteId,
          booking.loaner_vehicle_id,
        );
        return booking;
      });

      return mapLoanerBooking(updated, await this.canReadCustomer());
    } catch (error) {
      this.rethrowLoanerConstraintIfNeeded(error);
      throw error;
    }
  }

  /** The new planned end entered at hand-over, checked; required once the old one has passed. */
  private resolveHandOverEnd(
    dto: HandOverLoanerBookingDto,
    existing: { planned_from: Date; planned_to: Date },
    handedOverAt: Date,
  ): Date | undefined {
    const next = dto.plannedTo
      ? this.parseDate(dto.plannedTo, 'plannedTo')
      : undefined;
    assertLoanerHandOverEndGiven(handedOverAt, existing.planned_to, next);
    if (!next) return undefined;
    this.assertPlannedEndNotPast(next);
    this.assertPlannedRange(handedOverAt, next);
    assertLongLoanerPeriodConfirmed(
      // The car leaves now: a late pickup does not count the days nobody had it.
      { from: handedOverAt, to: next },
      { from: existing.planned_from, to: existing.planned_to },
      dto.confirmLongPeriod,
    );
    return next;
  }

  async listVehicleDamages(loanerVehicleId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.findFleetVehicleOrThrow(tenantId, siteId, loanerVehicleId);
    return {
      data: await listLoanerVehicleDamages(
        this.prisma,
        tenantId,
        loanerVehicleId,
      ),
    };
  }

  async getVehicleDamagePhoto(loanerVehicleId: string, damageId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.findFleetVehicleOrThrow(tenantId, siteId, loanerVehicleId);
    const photoDataUrl = await findLoanerDamagePhoto(
      this.prisma,
      tenantId,
      loanerVehicleId,
      damageId,
    );
    if (!photoDataUrl) {
      throw new NotFoundException(`Loaner damage photo ${damageId} not found`);
    }
    return { photoDataUrl };
  }

  async returnBooking(id: string, dto: ReturnLoanerBookingDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);

    const existing = await this.findBookingOrThrow(tenantId, siteId, id);
    if (
      existing.odometer_out != null &&
      dto.odometerIn < existing.odometer_out
    ) {
      throw loanerOdometerInInvalidException(existing.odometer_out);
    }

    if (dto.workshopOrderId) {
      await this.assertWorkshopOrderInSite(
        tenantId,
        siteId,
        dto.workshopOrderId,
        existing.customer_id,
        LOANER_ORDER_CLOSED_FOR_BILLING,
      );
    }

    const now = getLoanerNow();
    const returnedAt = boundLoanerReturnTime(
      resolveLoanerActualTime(dto.returnedAt, now),
      existing.handed_over_at,
    );
    assertLoanerTimeReason(returnedAt, now, dto.timeReason);
    const enteredById = await this.resolveActorUserId(tenantId);
    assertReturnOdometerPlausible(
      existing,
      dto.odometerIn,
      returnedAt,
      dto.confirmOdometerJump,
    );
    const fee = this.resolveReturnFee(existing, dto, returnedAt);

    const charges = await prepareLoanerCharges(this.prisma, {
      tenantId,
      siteId,
      inputs: dto.charges,
      fuel: {
        tankLiters: await this.findTankLiters(
          tenantId,
          siteId,
          existing.loaner_vehicle_id,
        ),
        fuelOut: existing.fuel_out,
        fuelIn: dto.fuelIn,
      },
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      await assertSplitInvoicingAllowedFor(tx, tenantId, [fee.costBearer]);
      if (dto.returnedAt && existing.handed_over_at) {
        await assertLoanerTimeFree(tx, {
          tenantId,
          loanerVehicleId: existing.loaner_vehicle_id,
          bookingId: id,
          from: existing.handed_over_at,
          to: returnedAt,
        });
      }
      const result = await tx.loanerBooking.updateMany({
        where: {
          tenant_id: tenantId,
          id,
          status: LoanerBookingStatus.HANDED_OVER,
          loaner_vehicle: { site_id: siteId },
        },
        data: {
          status: LoanerBookingStatus.RETURNED,
          returned_at: returnedAt,
          return_entered_at: now,
          return_entered_by_user_id: enteredById,
          return_time_reason: dto.timeReason ?? null,
          odometer_in: dto.odometerIn,
          fuel_in: dto.fuelIn,
          damage_notes_in: dto.damageNotesIn ?? null,
          ...(dto.workshopOrderId && {
            workshop_order_id: dto.workshopOrderId,
          }),
          ...(fee.notes !== undefined && { notes: fee.notes }),
        },
      });
      if (result.count === 0) {
        await this.throwReturnNotAllowed(tx, tenantId, id);
      }

      const booking = await tx.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id },
        include: LOANER_BOOKING_INCLUDE,
      });
      const vehicleStatus = await this.syncLoanerVehicleStatus(
        tx,
        tenantId,
        siteId,
        booking.loaner_vehicle_id,
      );
      const newDamageCount = await recordLoanerDamages(tx, {
        tenantId,
        loanerVehicleId: booking.loaner_vehicle_id,
        bookingId: id,
        phase: 'RETURN',
        damages: dto.newDamages,
      });
      await syncLoanerDamageClaim(tx, {
        tenantId,
        bookingId: id,
        actorUserId: enteredById,
      });
      await advanceVehicleMileage(
        tx,
        tenantId,
        booking.loaner_vehicle.vehicle_id,
        dto.odometerIn,
      );
      const { feeOutcome, lineItemId } = await this.attachReturnFeeLine(tx, {
        tenantId,
        siteId,
        orderId: booking.workshop_order_id,
        ...fee,
      });
      if (fee.feeCents > 0) {
        await tx.loanerBooking.updateMany({
          where: { tenant_id: tenantId, id },
          data: toLoanerFeeColumns(fee, lineItemId),
        });
      }
      await createLoanerCharges(tx, {
        tenantId,
        siteId,
        bookingId: id,
        orderId: booking.workshop_order_id,
        charges,
      });
      const claim = await tx.loanerBooking.findFirst({
        where: { tenant_id: tenantId, id },
        select: { damage_claim_due_on: true, damage_claim_rule: true },
      });
      return {
        booking: { ...booking, ...claim },
        feeOutcome,
        newDamageCount,
        vehicleStatus,
      };
    });

    return {
      ...mapLoanerBooking(updated.booking, await this.canReadCustomer()),
      feeOutcome: updated.feeOutcome,
      newDamageCount: updated.newDamageCount,
      vehicleStatus: updated.vehicleStatus,
    };
  }

  /** The newest return of a fleet vehicle, the only one that can be corrected. */
  async getLastReturn(loanerVehicleId: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.findFleetVehicleOrThrow(tenantId, siteId, loanerVehicleId);
    const canReadCustomer = await this.canReadCustomer();
    const booking = await this.prisma.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        status: LoanerBookingStatus.RETURNED,
      },
      orderBy: { returned_at: 'desc' },
      include: bookingListInclude(canReadCustomer),
    });
    return {
      booking: booking ? mapLoanerBooking(booking, canReadCustomer) : null,
    };
  }

  async correctReturn(id: string, dto: CorrectLoanerReturnDto) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const existing = await this.findBookingOrThrow(tenantId, siteId, id);
    if (
      existing.status !== LoanerBookingStatus.RETURNED ||
      !existing.returned_at
    ) {
      throw loanerReturnNotCorrectableException();
    }
    if (!dto.reason) {
      throw loanerCorrectionReasonRequiredException();
    }
    if (
      existing.odometer_out != null &&
      dto.odometerIn < existing.odometer_out
    ) {
      throw loanerOdometerInInvalidException(existing.odometer_out);
    }
    const now = getLoanerNow();
    const times = resolveCorrectedTimes(
      { ...existing, returned_at: existing.returned_at },
      dto,
      now,
    );
    if (dto.odometerIn !== existing.odometer_in) {
      assertReturnOdometerPlausible(
        { ...existing, handed_over_at: times.handedOverAt },
        dto.odometerIn,
        times.returnedAt,
        dto.confirmOdometerJump,
      );
    }
    const fleetVehicle = await this.findFleetVehicleOrThrow(
      tenantId,
      siteId,
      existing.loaner_vehicle_id,
    );

    const enteredById = await this.resolveActorUserId(tenantId);
    const { booking, feeCorrection } = await this.prisma.$transaction(
      async (tx) => {
        const feeCorrection = await applyLoanerReturnCorrection(tx, {
          tenantId,
          siteId,
          booking: existing,
          vehicleId: fleetVehicle.vehicle_id,
          dto,
          times,
          enteredById,
          reason: dto.reason,
          now,
        });
        await syncLoanerDamageClaim(tx, {
          tenantId,
          bookingId: id,
          actorUserId: enteredById,
        });
        const booking = await tx.loanerBooking.findFirstOrThrow({
          where: { tenant_id: tenantId, id },
          include: LOANER_BOOKING_INCLUDE,
        });
        return { booking, feeCorrection };
      },
    );

    return {
      ...mapLoanerBooking(booking, await this.canReadCustomer()),
      ...(feeCorrection && { feeCorrection }),
    };
  }

  private async throwReturnNotAllowed(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<never> {
    const current = await tx.loanerBooking.findFirst({
      where: { tenant_id: tenantId, id },
      select: { status: true },
    });
    if (
      current?.status === LoanerBookingStatus.RETURNED ||
      current?.status === LoanerBookingStatus.CANCELLED ||
      current?.status === LoanerBookingStatus.NO_SHOW
    ) {
      throw loanerAlreadyReturnedException();
    }
    throw loanerReturnBeforeHandoverException();
  }

  /** Cost, bearer and reason of a return; a reason is required for changed or not customer-paid cost. */
  private resolveReturnFee(
    booking: {
      planned_from: Date;
      planned_to: Date;
      handed_over_at: Date | null;
      agreed_daily_rate_cents: number | null;
      notes: string | null;
    },
    dto: ReturnLoanerBookingDto,
    now: Date,
  ) {
    const cost = computeLoanerReturnCost({
      plannedFrom: booking.planned_from,
      plannedTo: booking.planned_to,
      handedOverAt: booking.handed_over_at,
      returnedAt: now,
      dailyRateCents: booking.agreed_daily_rate_cents,
    });
    const costBearer = dto.costBearer ?? CostBearer.CUSTOMER;
    const feeCents = dto.feeCents ?? cost.suggestedCents;
    const feeReason = dto.feeReason?.trim() || null;
    const changed =
      feeCents !== cost.suggestedCents || costBearer !== CostBearer.CUSTOMER;
    if (changed && !feeReason) {
      throw loanerFeeReasonRequiredException();
    }
    const notes = feeReason
      ? [booking.notes, `${LOANER_FEE_DESCRIPTION}: ${feeReason}`]
          .filter(Boolean)
          .join('\n')
      : undefined;
    return { cost, costBearer, feeCents, feeReason, notes };
  }

  /** Cost proposal for the return dialog (actual duration up to now). */
  async getReturnCostPreview(id: string, returnedAt?: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const booking = await this.findBookingOrThrow(tenantId, siteId, id);
    const cost = computeLoanerReturnCost({
      plannedFrom: booking.planned_from,
      plannedTo: booking.planned_to,
      handedOverAt: booking.handed_over_at,
      returnedAt: resolveLoanerActualTime(returnedAt, getLoanerNow()),
      dailyRateCents: booking.agreed_daily_rate_cents,
    });
    const order = booking.workshop_order_id
      ? await this.prisma.workshopOrder.findFirst({
          where: {
            tenant_id: tenantId,
            id: booking.workshop_order_id,
            site_id: siteId,
          },
          select: { status: true },
        })
      : null;
    const settings = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { split_invoicing_enabled: true },
    });
    const orderInvoiced =
      booking.workshop_order_id && order
        ? await isWorkshopOrderBilled(this.prisma, {
            tenantId,
            orderId: booking.workshop_order_id,
            status: order.status,
            costBearer: CostBearer.CUSTOMER,
          })
        : false;
    const charging = await loadLoanerChargeSettings(this.prisma, tenantId);
    return {
      ...cost,
      tankLiters: await this.findTankLiters(
        tenantId,
        siteId,
        booking.loaner_vehicle_id,
      ),
      fuelPriceCentsPerLiter: charging.fuelPriceCentsPerLiter,
      fuelFlatFeeCents: charging.fuelFlatFeeCents,
      nonTaxableAccountSet: charging.nonTaxableGroup !== null,
      nonTaxableKinds: LOANER_CHARGE_KINDS.filter(
        (kind) => charging.taxTypes[kind] === 'NON_TAXABLE',
      ),
      splitInvoicingEnabled: settings?.split_invoicing_enabled === true,
      fuelOut: booking.fuel_out,
      workshopOrderId: booking.workshop_order_id,
      customerId: booking.customer_id,
      orderInvoiced,
    };
  }

  private async findTankLiters(
    tenantId: string,
    siteId: string,
    loanerVehicleId: string,
  ): Promise<number | null> {
    const vehicle = await this.prisma.loanerVehicle.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, id: loanerVehicleId },
      select: { tank_liters: true },
    });
    return vehicle?.tank_liters ?? null;
  }

  /** Hangs the loaner cost on the linked order as a FEE line (not on an invoiced order). */
  private async attachReturnFeeLine(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      siteId: string;
      orderId: string | null;
      cost: ReturnType<typeof computeLoanerReturnCost>;
      feeCents: number;
      costBearer: CostBearer;
      feeReason: string | null;
    },
  ): Promise<{
    feeOutcome: NonNullable<LoanerBookingResponse['feeOutcome']>;
    lineItemId?: string;
  }> {
    const { tenantId, orderId, cost, feeCents, costBearer, feeReason } = params;
    if (!orderId) return { feeOutcome: 'NO_ORDER' };
    if (feeCents === 0) return { feeOutcome: 'NOT_CHARGED' };
    const order = await tx.workshopOrder.findFirst({
      where: { tenant_id: tenantId, id: orderId, site_id: params.siteId },
      select: { status: true },
    });
    if (!order) return { feeOutcome: 'NO_ORDER' };
    const billed = await isWorkshopOrderBilled(tx, {
      tenantId,
      orderId,
      status: order.status,
      costBearer,
    });
    if (billed) return { feeOutcome: 'ORDER_INVOICED' };

    const { id: taskId } = await findOrCreateStorageFeeTask(
      tx,
      tenantId,
      orderId,
      LOANER_FEE_DESCRIPTION,
    );
    // An editor still holding the old version must get the conflict, not drop the fee line.
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
    const line = buildLoanerFeeLineItemData({
      tenantId,
      workshopTaskId: taskId,
      ...resolveLoanerFeeLineAmount(cost, feeCents),
      vatRate: await loadLoanerFeeVatRate(tx, tenantId, params.siteId),
      costBearer,
    });
    const created = await tx.workshopTaskLineItem.create({
      data: {
        ...line,
        customer_share_pct: loanerCustomerSharePct(costBearer),
        fitment_notes: feeReason,
      },
    });
    return { feeOutcome: 'ATTACHED', lineItemId: created.id };
  }

  /** Handed-over loaners whose planned return has passed. */
  async listOverdue(asOfRaw?: string) {
    return this.listBookingsDueBy(
      asOfRaw,
      LoanerBookingStatus.HANDED_OVER,
      'planned_to',
    );
  }

  /** Reservations whose planned pickup has passed without a hand-over. */
  async listNotPickedUp(asOfRaw?: string) {
    return this.listBookingsDueBy(
      asOfRaw,
      LoanerBookingStatus.RESERVED,
      'planned_from',
    );
  }

  private async listBookingsDueBy(
    asOfRaw: string | undefined,
    status: LoanerBookingStatus,
    dueField: 'planned_from' | 'planned_to',
  ) {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const asOf = asOfRaw ? this.parseDate(asOfRaw, 'asOf') : getLoanerNow();

    const canReadCustomer = await this.canReadCustomer();
    const rows = await this.prisma.loanerBooking.findMany({
      where: {
        tenant_id: tenantId,
        loaner_vehicle: { site_id: siteId },
        status,
        [dueField]: { lt: asOf },
      },
      include: bookingListInclude(canReadCustomer),
      orderBy: [{ [dueField]: 'asc' }],
    });

    return {
      data: rows.map((row) => mapLoanerBooking(row, canReadCustomer)),
      asOf: asOf.toISOString(),
    };
  }

  /**
   * Overdue loaner rows for the supervision triage inbox across every site
   * the caller may operate on. Does not require an active session site.
   * Overdue returns (handed over, `planned_to` passed) and not-picked-up
   * reservations (`planned_from` passed) are told apart by `reason`.
   */
  async listOverdueTriageCandidates(
    tenantId: string,
    siteIds: readonly string[],
    asOf: Date = getLoanerNow(),
  ) {
    if (siteIds.length === 0) {
      return [];
    }

    const rows = await this.prisma.loanerBooking.findMany({
      where: {
        tenant_id: tenantId,
        loaner_vehicle: { site_id: { in: [...siteIds] } },
        returned_at: null,
        OR: [
          {
            status: LoanerBookingStatus.HANDED_OVER,
            planned_to: { lt: asOf },
          },
          {
            status: LoanerBookingStatus.RESERVED,
            planned_from: { lt: asOf },
          },
        ],
      },
      select: {
        id: true,
        status: true,
        createdAt: true,
        planned_from: true,
        planned_to: true,
        loaner_vehicle_id: true,
        loaner_vehicle: { select: { site_id: true } },
      },
      orderBy: [{ planned_to: 'asc' }],
    });

    return rows.map((row) => {
      const notPickedUp = row.status === LoanerBookingStatus.RESERVED;
      return {
        kind: 'OVERDUE_LOANER' as const,
        entity_id: row.id,
        site_id: row.loaner_vehicle.site_id,
        reason: notPickedUp ? 'LOANER_NOT_PICKED_UP' : 'LOANER_RETURN_OVERDUE',
        created_at: row.createdAt,
        due_at: notPickedUp ? row.planned_from : row.planned_to,
        record_link: `/workshop/loaner-vehicles?vehicle=${row.loaner_vehicle_id}`,
        allowed_action: 'OPEN_RECORD' as const,
      };
    });
  }

  /** @internal exposed for unit tests */
  parseDate(value: string, field: string): Date {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid date for ${field}.`);
    }
    return parsed;
  }

  /** @internal exposed for unit tests */
  assertPlannedRange(from: Date, to: Date): void {
    if (from >= to) {
      throw new BadRequestException('plannedTo must be after plannedFrom.');
    }
  }

  /** New bookings may not end in the past; `plannedFrom` in the past is allowed. */
  assertPlannedEndNotPast(to: Date): void {
    if (to.getTime() < getLoanerNow().getTime()) {
      throw loanerPeriodEndInPastException();
    }
  }

  /** @internal exposed for unit tests */
  rethrowOverlapIfNeeded(error: unknown): void {
    this.rethrowLoanerConstraintIfNeeded(error);
  }

  /** The period of an active booking that overlaps the requested range, if any. */
  private async findOverlappingPeriod(
    client: Pick<PrismaService, 'loanerBooking'>,
    input: {
      tenantId: string;
      vehicleId: string;
      from: Date;
      to: Date;
      excludeBookingId?: string;
    },
  ): Promise<LoanerOverlapPeriod | undefined> {
    const other = await client.loanerBooking.findFirst({
      where: {
        tenant_id: input.tenantId,
        loaner_vehicle_id: input.vehicleId,
        status: { in: [...ACTIVE_LOANER_BOOKING_STATUSES] },
        planned_from: { lt: input.to },
        planned_to: { gt: input.from },
        ...(input.excludeBookingId && { id: { not: input.excludeBookingId } }),
      },
      orderBy: { planned_from: 'asc' },
      select: { planned_from: true, planned_to: true },
    });
    return other
      ? { from: other.planned_from, to: other.planned_to }
      : undefined;
  }

  /** @internal exposed for unit tests */
  async resolveOverlapPeriod(
    error: unknown,
    client: Pick<PrismaService, 'loanerBooking'>,
    input: {
      tenantId: string;
      vehicleId: string;
      from: Date;
      to: Date;
      excludeBookingId?: string;
    },
  ): Promise<LoanerOverlapPeriod | undefined> {
    if (
      !this.isLoanerOverlapError(error) &&
      !this.isLoanerSerializationConflict(error)
    ) {
      return undefined;
    }
    return (
      (await this.findOverlappingPeriod(client, input)) ?? {
        from: input.from,
        to: input.to,
      }
    );
  }

  /** @internal exposed for unit tests */
  rethrowLoanerConstraintIfNeeded(
    error: unknown,
    overlapPeriod?: LoanerOverlapPeriod,
  ): void {
    if (this.isLoanerOverlapError(error)) {
      throw loanerOverlapException(overlapPeriod);
    }
    if (this.isLoanerVehicleOnLoanError(error)) {
      throw loanerVehicleOnLoanException();
    }
  }

  /** @internal exposed for unit tests */
  rethrowLoanerBookingCreateError(
    error: unknown,
    overlapPeriod?: LoanerOverlapPeriod,
  ): void {
    if (this.isLoanerSerializationConflict(error)) {
      throw loanerOverlapException(overlapPeriod);
    }
    this.rethrowLoanerConstraintIfNeeded(error, overlapPeriod);
  }

  private isLoanerSerializationConflict(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2034' &&
      error.meta?.modelName === 'LoanerBooking'
    );
  }

  /** @internal exposed for unit tests */
  isLoanerOverlapError(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const databaseCode =
        error.meta &&
        typeof error.meta === 'object' &&
        'database_error_code' in error.meta
          ? String(
              (error.meta as { database_error_code?: unknown })
                .database_error_code,
            )
          : undefined;
      if (databaseCode === '23P01') {
        return true;
      }
    }

    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : JSON.stringify(error);

    return (
      message.includes('23P01') ||
      message.includes('loaner_bookings_no_active_overlap')
    );
  }

  /** @internal exposed for unit tests */
  isLoanerVehicleOnLoanError(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        const target = error.meta?.target;
        const targetText = Array.isArray(target)
          ? target.join(',')
          : typeof target === 'string'
            ? target
            : '';
        if (
          targetText.includes('loaner_bookings_one_handed_over_per_vehicle')
        ) {
          return true;
        }
      }
    }

    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : JSON.stringify(error);

    return message.includes('loaner_bookings_one_handed_over_per_vehicle');
  }

  /** A sale may have committed since the fleet row was read; the lock makes both wait for each other. */
  private async lockAndAssertStillHouseVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ): Promise<void> {
    await lockVehicleForPartyWrite(tx, tenantId, vehicleId);
    const current = await tx.vehicle.findFirst({
      where: { tenant_id: tenantId, id: vehicleId },
      select: { customer_id: true },
    });
    if (current?.customer_id) {
      throw loanerFleetNotBookableException();
    }
  }

  private assertFleetBookable(
    vehicle: Pick<LoanerVehicle, 'active' | 'status'> & {
      vehicle?: { customer_id: string | null } | null;
    },
  ): void {
    if (vehicle.vehicle?.customer_id) {
      throw loanerFleetNotBookableException(
        'This vehicle now belongs to a customer and cannot be lent.',
      );
    }
    if (!vehicle.active) {
      throw loanerFleetNotBookableException(
        'This loaner vehicle is inactive and cannot be booked.',
      );
    }
    if (
      vehicle.status === LoanerVehicleStatus.MAINTENANCE ||
      vehicle.status === LoanerVehicleStatus.RETIRED
    ) {
      throw loanerFleetNotBookableException();
    }
  }

  private async assertCancelAllowed(
    tenantId: string,
    siteId: string,
    id: string,
  ): Promise<void> {
    const existing = await this.findBookingOrThrow(tenantId, siteId, id);
    if (
      existing.status === LoanerBookingStatus.RETURNED ||
      existing.status === LoanerBookingStatus.CANCELLED ||
      existing.status === LoanerBookingStatus.NO_SHOW
    ) {
      throw loanerAlreadyReturnedException();
    }
    if (existing.status === LoanerBookingStatus.HANDED_OVER) {
      throw loanerInvalidHandoverStateException(
        'Handed-over bookings must be returned, not cancelled.',
      );
    }
    throw loanerInvalidHandoverStateException(
      'Only reserved bookings can be cancelled.',
    );
  }

  private async findFleetVehicleOrThrow(
    tenantId: string,
    siteId: string,
    id: string,
  ) {
    const row = await this.prisma.loanerVehicle.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, id },
      include: loanerVehicleInclude(tenantId),
    });
    if (!row) {
      throw new NotFoundException(`Loaner vehicle ${id} not found`);
    }
    return row;
  }

  /** A handed-over booking may only get a new return date or a workshop order. */
  private assertOnlyPlannedToChange(dto: UpdateLoanerBookingDto): void {
    if (
      dto.plannedFrom !== undefined ||
      dto.customerId !== undefined ||
      dto.notes !== undefined ||
      hasLoanerRateInput(dto)
    ) {
      throw loanerInvalidHandoverStateException(
        'Only the planned return date and the workshop order of a handed-over booking can be changed.',
      );
    }
  }

  /** A car that is out may only be extended into a period no follow-up booking needs. */
  private async assertExtensionFree(
    tenantId: string,
    siteId: string,
    existing: Parameters<LoanerVehiclesService['assertNoFollowUpConflict']>[2],
    dto: UpdateLoanerBookingDto,
  ) {
    // Only an order link is changed: an already overdue car must not block it.
    if (dto.plannedTo === undefined) return;
    await this.assertNoFollowUpConflict(
      tenantId,
      siteId,
      existing,
      this.parseDate(dto.plannedTo, 'plannedTo'),
    );
  }

  /** Reports the next active booking of the vehicle that the new end would overlap. */
  private async assertNoFollowUpConflict(
    tenantId: string,
    siteId: string,
    existing: {
      id: string;
      loaner_vehicle_id: string;
      planned_from: Date;
    },
    plannedTo: Date,
  ): Promise<void> {
    const next = await this.prisma.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        id: { not: existing.id },
        loaner_vehicle_id: existing.loaner_vehicle_id,
        loaner_vehicle: { site_id: siteId },
        status: { in: [...ACTIVE_LOANER_BOOKING_STATUSES] },
        planned_from: { lt: plannedTo },
        planned_to: { gt: existing.planned_from },
      },
      include: LOANER_BOOKING_INCLUDE,
      orderBy: [{ planned_from: 'asc' }],
    });
    if (next) {
      throw loanerOverlapException(
        { from: next.planned_from, to: next.planned_to },
        next.customer,
      );
    }
  }

  private async findBookingOrThrow(
    tenantId: string,
    siteId: string,
    id: string,
    include:
      | typeof LOANER_BOOKING_INCLUDE
      | ReturnType<typeof bookingDetailInclude> = LOANER_BOOKING_INCLUDE,
  ) {
    const row = await this.prisma.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        id,
        loaner_vehicle: { site_id: siteId },
      },
      include,
    });
    if (!row) {
      throw new NotFoundException(`Loaner booking ${id} not found`);
    }
    return row;
  }

  /** Only vehicles without a customer holder (house vehicles) may join the loaner fleet. */
  private async assertVehicleFleetEligible(
    tenantId: string,
    vehicleId: string,
  ) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { tenant_id: tenantId, id: vehicleId },
      select: {
        id: true,
        customer: {
          select: { first_name: true, last_name: true, company_name: true },
        },
      },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${vehicleId} not found`);
    }
    if (vehicle.customer) {
      const { company_name, first_name, last_name } = vehicle.customer;
      throw loanerVehicleCustomerOwnedException(
        company_name ||
          [first_name, last_name].filter(Boolean).join(' ') ||
          '–',
      );
    }
  }

  private async assertCustomerInTenant(tenantId: string, customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { tenant_id: tenantId, id: customerId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException(`Customer ${customerId} not found`);
    }
  }

  /** A new order link or a customer change must keep order and customer consistent. */
  private async assertUpdatedOrderLink(
    tenantId: string,
    siteId: string,
    existing: {
      customer_id: string;
      workshop_order_id: string | null;
      status: LoanerBookingStatus;
    },
    dto: UpdateLoanerBookingDto,
  ) {
    // `null` removes the link, so there is nothing left to protect.
    if (dto.workshopOrderId === null) return;
    const orderId = dto.workshopOrderId ?? existing.workshop_order_id;
    if (!orderId || (!dto.workshopOrderId && !dto.customerId)) return;
    await this.assertWorkshopOrderInSite(
      tenantId,
      siteId,
      orderId,
      dto.customerId ?? existing.customer_id,
      // An already linked order stays valid for notes/date edits; only new links must be open.
      // A car that is out may still get its (completed, not yet invoiced) repair order.
      orderId === existing.workshop_order_id
        ? []
        : existing.status === LoanerBookingStatus.HANDED_OVER
          ? LOANER_ORDER_CLOSED_FOR_BILLING
          : LOANER_ORDER_CLOSED_FOR_NEW_LOAN,
    );
  }

  private async assertWorkshopOrderInSite(
    tenantId: string,
    siteId: string,
    workshopOrderId: string,
    customerId: string,
    closedStatuses: readonly WorkshopOrderStatus[] = LOANER_ORDER_CLOSED_FOR_NEW_LOAN,
  ) {
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        tenant_id: tenantId,
        id: workshopOrderId,
        site_id: siteId,
      },
      select: { id: true, customer_id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException(
        `Workshop order ${workshopOrderId} not found`,
      );
    }
    this.assertOrderMatchesBooking(order, customerId, closedStatuses);
  }

  /** The order must belong to the booking's customer and not be in one of the closed statuses. */
  private assertOrderMatchesBooking(
    order: { customer_id: string | null; status: WorkshopOrderStatus },
    customerId: string,
    closedStatuses: readonly WorkshopOrderStatus[] = LOANER_ORDER_CLOSED_FOR_NEW_LOAN,
  ) {
    if (order.customer_id !== customerId) {
      throw loanerOrderCustomerMismatchException();
    }
    if (closedStatuses.includes(order.status)) {
      throw loanerOrderNotOpenException();
    }
  }

  private async assertEmployeeInTenant(tenantId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { tenant_id: tenantId, id: employeeId, is_active: true },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
  }

  /** Explicit employee, else the employee linked to the signed-in user (AUT-2010). */
  private async resolveLicenceChecker(
    tenantId: string,
    explicitId: string | undefined,
  ): Promise<string | null> {
    if (explicitId) {
      await this.assertEmployeeInTenant(tenantId, explicitId);
      return explicitId;
    }
    const authUser = this.tenantContext.getAuthenticatedUser();
    if (!authUser?.userId) return null;
    const userId = await this.resolveInternalUserId(authUser.userId, tenantId);
    if (!userId) return null;
    const employee = await this.prisma.employee.findFirst({
      where: { tenant_id: tenantId, user_id: userId, is_active: true },
      select: { id: true },
    });
    return employee?.id ?? null;
  }

  private async resolveActorUserId(tenantId: string): Promise<string | null> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    return authUser?.userId
      ? this.resolveInternalUserId(authUser.userId, tenantId)
      : null;
  }

  private async resolveInternalUserId(
    firebaseUid: string,
    tenantId: string,
  ): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { firebaseUid, active_tenant_id: tenantId },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private async syncLoanerVehicleStatus(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    loanerVehicleId: string,
  ): Promise<LoanerVehicleStatus | undefined> {
    const vehicle = await tx.loanerVehicle.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: loanerVehicleId,
      },
      select: { status: true, prepare_after_return: true },
    });
    if (!vehicle) {
      return undefined;
    }
    if (
      vehicle.status === LoanerVehicleStatus.MAINTENANCE ||
      vehicle.status === LoanerVehicleStatus.RETIRED
    ) {
      return vehicle.status;
    }

    const handedOver = await tx.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        status: LoanerBookingStatus.HANDED_OVER,
      },
      select: { id: true },
    });

    const nextStatus = resolveLoanerVehicleStatus(vehicle, handedOver !== null);

    if (vehicle.status !== nextStatus) {
      await tx.loanerVehicle.update({
        where: { tenant_id_id: { tenant_id: tenantId, id: loanerVehicleId } },
        data: { status: nextStatus },
      });
    }
    return nextStatus;
  }
}
