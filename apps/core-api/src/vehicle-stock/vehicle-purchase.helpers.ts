import { ACTIVE_AGAIN } from '../vehicle/lifecycle/vehicle-active-again.js';
import { withPlateNormalized } from '../vehicle/vehicle-plate.util.js';
import { splitTradeInValue } from './trade-in-actual-value.js';
import { resolveVehicleMakeBrandId } from '../vehicle/vehicle-make-brand.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  Prisma,
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleRecordSource,
  VehicleStockStatus,
  type VehiclePurchaseTaxBasis,
} from '@prisma/client';
import {
  assertPurchaseTaxAnswer,
  isNewOrDemo,
  purchaseTaxScheme,
} from './vehicle-tax.js';
import { DEALER_INVENTORY_ROLES } from '../site/site.constants.js';
import {
  assertActiveTargetSiteMembership,
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import {
  VEHICLE_IDENTITY_RESET,
  normalizeVehicleIdentityValue,
  normalizeVehicleIdentityValueOrNull,
} from '../vehicle/vehicle-identity.util.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import { payableDueDate } from './payables/vehicle-payable.helpers.js';
import { assertPurchaseIdentityForReceipt } from './vehicle-purchase.identity.js';
import { collectOverwriteWarnings } from './vehicle-overwrite-warnings.js';
import type { CreateVehiclePurchaseDto } from './dto/create-vehicle-purchase.dto.js';
import type { PatchVehiclePurchaseDto } from './dto/patch-vehicle-purchase.dto.js';
import {
  assertTenantCustomerExists,
  assertTenantStorageLocationExists,
  assertTenantVendorExists,
} from './vehicle-stock-ref.validator.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import type { ClearedCustomFieldDto } from '../vehicle/dto/cleared-custom-field.dto.js';

export const ACTIVE_STOCK_STATUSES: VehicleStockStatus[] = [
  VehicleStockStatus.ON_ORDER,
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
  VehicleStockStatus.IN_PREP,
];

type VinLookupClient = Pick<Prisma.TransactionClient, 'vehicle'>;

export function vinInStockException(vehicleId: string): ConflictException {
  return new ConflictException({
    code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
    message: 'VIN is already in dealer stock',
    vehicleId,
  });
}

/** Any car of the tenant with this VIN, in stock or not. */
export async function findKnownVehicleIdByVin(
  client: VinLookupClient,
  tenantId: string,
  rawVin: string | null | undefined,
): Promise<string | null> {
  const vin = normalizeVehicleIdentityValueOrNull(rawVin);
  if (!vin) return null;
  const found = await client.vehicle.findFirst({
    where: { tenant_id: tenantId, vin },
    select: { id: true },
  });
  return found?.id ?? null;
}

/** Id of the tenant's vehicle with this VIN that is already active dealer stock, else null. */
export async function findStockVehicleIdByVin(
  client: VinLookupClient,
  tenantId: string,
  rawVin: string | null | undefined,
): Promise<string | null> {
  const vin = normalizeVehicleIdentityValueOrNull(rawVin);
  if (!vin) return null;
  const found = await client.vehicle.findFirst({
    where: {
      tenant_id: tenantId,
      vin,
      stock_status: { in: ACTIVE_STOCK_STATUSES },
      // A new or demo car counts only once a purchase recorded it; imported ones may still be received.
      OR: [
        { inventory_role: VehicleInventoryRole.USED },
        {
          inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
          purchases: {
            some: {
              tenant_id: tenantId,
              status: VehiclePurchaseStatus.RECEIVED,
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  return found?.id ?? null;
}

export async function assertVinNotInStock(
  client: VinLookupClient,
  tenantId: string,
  rawVin: string | null | undefined,
): Promise<void> {
  const vehicleId = await findStockVehicleIdByVin(client, tenantId, rawVin);
  if (vehicleId) throw vinInStockException(vehicleId);
}

export function resolveSellerValidationTarget(
  dto: PatchVehiclePurchaseDto,
  current: {
    seller_type: VehiclePurchaseSellerType;
    vendor_id?: string | null;
    customer_id?: string | null;
  },
): CreateVehiclePurchaseDto {
  const nextSeller = dto.seller_type ?? current.seller_type;
  return {
    seller_type: nextSeller,
    vendor_id:
      dto.vendor_id !== undefined
        ? (dto.vendor_id ?? undefined)
        : (current.vendor_id ?? undefined),
    customer_id:
      dto.customer_id !== undefined
        ? (dto.customer_id ?? undefined)
        : (current.customer_id ?? undefined),
  } as CreateVehiclePurchaseDto;
}

export function assertSeller(dto: {
  seller_type: VehiclePurchaseSellerType;
  vendor_id?: string | null;
  customer_id?: string | null;
}): void {
  if (dto.seller_type === VehiclePurchaseSellerType.VENDOR && !dto.vendor_id) {
    throw new BadRequestException({
      code: 'VEHICLE_PURCHASE_VENDOR_REQUIRED',
      message: 'vendor_id is required for vendor purchases',
    });
  }
  if (
    dto.seller_type === VehiclePurchaseSellerType.CUSTOMER &&
    !dto.customer_id
  ) {
    throw new BadRequestException({
      code: 'VEHICLE_PURCHASE_CUSTOMER_REQUIRED',
      message: 'customer_id is required for private purchases',
    });
  }
}

export function validateRetargetingLot(
  loc: { site_id: string | null; type: LocationType } | null,
  targetSiteId: string,
): void {
  if (
    !loc ||
    loc.site_id !== targetSiteId ||
    loc.type !== LocationType.vehicle_lot
  ) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_LOT_SITE_MISMATCH',
      message: 'Destination lot must belong to target site',
    });
  }
}

export function assertDraftUpdatePreconditions(
  purchase: { status: VehiclePurchaseStatus; site_id: string | null },
  dto: PatchVehiclePurchaseDto,
  isRetargeting: boolean,
): void {
  if (purchase.status !== VehiclePurchaseStatus.DRAFT) {
    if (isRetargeting) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_PURCHASE_SITE_LOCKED',
        message:
          'Vehicle purchase site can only be changed while in DRAFT status',
      });
    }
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_NOT_DRAFT',
      message: 'Only DRAFT purchases can be updated',
    });
  }

  if (
    dto.expectedSiteId !== undefined &&
    purchase.site_id &&
    dto.expectedSiteId !== purchase.site_id
  ) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_CHANGED',
      message: 'Vehicle purchase site changed concurrently. Please refresh.',
    });
  }
}

export function prepareDraftUpdateData(
  dto: PatchVehiclePurchaseDto,
): Prisma.VehiclePurchaseUncheckedUpdateManyInput {
  return {
    seller_type: dto.seller_type,
    vendor_id:
      dto.vendor_id !== undefined
        ? dto.vendor_id
        : dto.seller_type === VehiclePurchaseSellerType.CUSTOMER
          ? null
          : undefined,
    customer_id:
      dto.customer_id !== undefined
        ? dto.customer_id
        : dto.seller_type === VehiclePurchaseSellerType.VENDOR
          ? null
          : undefined,
    vin:
      dto.vin !== undefined
        ? normalizeVehicleIdentityValueOrNull(dto.vin)
        : undefined,
    make: dto.make,
    model: dto.model,
    year: dto.year,
    engine_code: dto.engine_code,
    plate: dto.plate,
    color: dto.color,
    mileage: dto.mileage,
    key_number: dto.key_number,
    registration_certificate_no: dto.registration_certificate_no,
    pickerl_valid_until: dto.pickerl_valid_until,
    ...registrationDataFromDto(dto),
    purchase_price:
      dto.purchase_price !== undefined
        ? new Prisma.Decimal(dto.purchase_price)
        : undefined,
    location_id: dto.location_id,
    tax_basis: dto.tax_basis,
    seller_invoice_number: dto.seller_invoice_number,
    inventory_role: dto.inventory_role,
    contained_nova_amount: dto.contained_nova_amount,
  };
}

/** Date-only value the purchase form sends (YYYY-MM-DD); stored as DATE. */
function registrationDataFromDto(dto: {
  first_registration_date?: string | null;
  fuel_type?: string | null;
  power_kw?: number | null;
}) {
  return {
    // `null` clears the stored date; a missing (or empty) value leaves it unchanged.
    first_registration_date: dto.first_registration_date
      ? new Date(`${dto.first_registration_date.slice(0, 10)}T00:00:00.000Z`)
      : dto.first_registration_date === null
        ? null
        : undefined,
    fuel_type: dto.fuel_type,
    power_kw: dto.power_kw,
  };
}

/** Only values the purchase captured: an empty purchase field never clears the vehicle's data. */
function registrationDataForVehicle(purchase: {
  first_registration_date?: Date | null;
  fuel_type?: string | null;
  power_kw?: number | null;
}) {
  return {
    ...(purchase.first_registration_date
      ? { first_registration_date: purchase.first_registration_date }
      : {}),
    ...(purchase.fuel_type ? { fuel_type: purchase.fuel_type } : {}),
    ...(purchase.power_kw ? { power_kw: purchase.power_kw } : {}),
  };
}

export function buildLotStockPayload(
  purchase: {
    make: string;
    model: string;
    year: number;
    engine_code?: string | null;
    plate?: string | null;
    color?: string | null;
    mileage?: number | null;
    key_number?: string | null;
    registration_certificate_no?: string | null;
    first_registration_date?: Date | null;
    fuel_type?: string | null;
    power_kw?: number | null;
    site_id?: string | null;
    location_id?: string | null;
    purchase_price: Prisma.Decimal;
    received_at: Date | null;
    inventory_role: VehicleInventoryRole;
    tax_basis: VehiclePurchaseTaxBasis | null;
  },
  existingVehicle?: { plate: string | null } | null,
) {
  // A known vehicle keeps what the purchase left empty; a new one stores it as entered.
  const captured = <T>(value: T): T | undefined =>
    existingVehicle && (value === null || value === '') ? undefined : value;
  const plate = captured(purchase.plate);
  const resetIdentity =
    existingVehicle &&
    plate !== undefined &&
    normalizeVehicleIdentityValue(existingVehicle.plate) !==
      normalizeVehicleIdentityValue(plate);

  return withPlateNormalized({
    make: purchase.make,
    model: purchase.model,
    year: purchase.year,
    engine_code: captured(purchase.engine_code),
    plate,
    color: captured(purchase.color),
    mileage: captured(purchase.mileage),
    key_number: captured(purchase.key_number),
    registration_certificate_no: captured(purchase.registration_certificate_no),
    ...registrationDataForVehicle(purchase),
    site_id: purchase.site_id,
    location_id: purchase.location_id,
    inventory_role: purchase.inventory_role,
    stock_status: VehicleStockStatus.IN_STOCK,
    ...ACTIVE_AGAIN,
    stock_received_at: purchase.received_at,
    stock_cost_basis: purchase.purchase_price,
    // The receipt stores the answer first, so it is never null here.
    tax_scheme: purchaseTaxScheme(purchase.inventory_role, purchase.tax_basis!),
    ...(resetIdentity
      ? { ...VEHICLE_IDENTITY_RESET, identity_resolution_token: null }
      : {}),
  });
}

export interface LinkPurchaseParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  purchaseId: string;
  vehicleId: string;
  taxBasis?: VehiclePurchaseTaxBasis;
  /** Set on receipt: from then on the purchase is a payable (AUT-4417). */
  payableDueDate?: Date;
}

export async function linkPurchaseToVehicleHelper(
  params: LinkPurchaseParams,
): Promise<Prisma.VehiclePurchaseGetPayload<object>> {
  const linkedPurchase = await params.tx.vehiclePurchase.updateMany({
    where: {
      id: params.purchaseId,
      tenant_id: params.tenantId,
      site_id: params.siteId,
    },
    data: {
      vehicle_id: params.vehicleId,
      tax_basis: params.taxBasis,
      payable_due_date: params.payableDueDate,
    },
  });
  if (linkedPurchase.count === 0) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_CHANGED',
      message: 'Vehicle purchase changed while receiving; please retry',
    });
  }

  const receivedPurchase = await params.tx.vehiclePurchase.findFirst({
    where: {
      id: params.purchaseId,
      tenant_id: params.tenantId,
      site_id: params.siteId,
    },
  });
  if (!receivedPurchase) {
    throw new NotFoundException({
      code: 'VEHICLE_PURCHASE_NOT_FOUND',
      message: `Vehicle purchase ${params.purchaseId} not found`,
    });
  }
  return receivedPurchase;
}

export interface UpdateStockVehicleParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  /** Explicit confirmation to overwrite year/make/model of the known vehicle. */
  confirmStockDataOverwrite?: boolean;
  existing: {
    id: string;
    make: string;
    model: string;
    year: number;
    plate: string | null;
    mileage?: number | null;
    customer_id?: string | null;
    inventory_role?: VehicleInventoryRole;
    stock_status?: VehicleStockStatus | null;
    identity_resolution_generation: string | null;
    identity_resolution_token: string | null;
  };
  purchase: Prisma.VehiclePurchaseGetPayload<object>;
  vin: string;
  keepPartyIds?: string[];
  clearedCustomFields?: ClearedCustomFieldDto[];
}

function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Never silently overwrite a known vehicle: differing year, make or model, or any of the
 * `warnings` (owner, plate, mileage, open orders), demand the explicit flag.
 */
export function assertStockDataOverwriteConfirmed(
  existing: { make: string; model: string; year: number },
  purchase: { make: string; model: string; year: number },
  confirmed: boolean | undefined,
  warnings: Record<string, string> = {},
): void {
  if (confirmed) return;
  if (
    Object.keys(warnings).length === 0 &&
    existing.year === purchase.year &&
    sameText(existing.make, purchase.make) &&
    sameText(existing.model, purchase.model)
  ) {
    return;
  }
  throw new ConflictException({
    code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
    message: 'Purchase data differs from the known vehicle',
    currentYear: String(existing.year),
    newYear: String(purchase.year),
    currentMake: existing.make,
    newMake: purchase.make,
    currentModel: existing.model,
    newModel: purchase.model,
    ...warnings,
  });
}

/** Used stock, or a new or demo car that a purchase already recorded (an imported one has none). */
async function isRecordedDealerStock({
  tx,
  tenantId,
  existing,
}: UpdateStockVehicleParams): Promise<boolean> {
  if (
    !existing.stock_status ||
    !ACTIVE_STOCK_STATUSES.includes(existing.stock_status)
  ) {
    return false;
  }
  if (existing.inventory_role === VehicleInventoryRole.USED) return true;
  if (!isNewOrDemo(existing.inventory_role)) return false;
  // Read through the vehicle: the car is in stock once, whichever site's purchase recorded it.
  const recorded = await tx.vehicle.count({
    where: {
      id: existing.id,
      tenant_id: tenantId,
      purchases: {
        some: {
          tenant_id: tenantId,
          status: VehiclePurchaseStatus.RECEIVED,
        },
      },
    },
  });
  return recorded > 0;
}

export async function updateExistingStockVehicleHelper(
  params: UpdateStockVehicleParams,
): Promise<void> {
  // Already dealer stock: that is a refusal, not something to confirm.
  if (await isRecordedDealerStock(params)) {
    throw vinInStockException(params.existing.id);
  }
  assertStockDataOverwriteConfirmed(
    params.existing,
    params.purchase,
    params.confirmStockDataOverwrite,
    params.confirmStockDataOverwrite
      ? {}
      : await collectOverwriteWarnings({
          client: params.tx,
          tenantId: params.tenantId,
          vehicle: params.existing,
          incoming: params.purchase,
        }),
  );
  const stockData = buildLotStockPayload(params.purchase, params.existing);
  const flipped = await params.tx.vehicle.updateMany({
    where: {
      id: params.existing.id,
      tenant_id: params.tenantId,
      vin: params.vin,
      plate: params.existing.plate,
      identity_resolution_generation:
        params.existing.identity_resolution_generation ?? null,
      identity_resolution_token:
        params.existing.identity_resolution_token ?? null,
      OR: [
        { inventory_role: { not: VehicleInventoryRole.USED } },
        { stock_status: null },
        { stock_status: { notIn: ACTIVE_STOCK_STATUSES } },
      ],
    },
    data: {
      ...stockData,
      make_brand_id: await resolveVehicleMakeBrandId(
        params.tx,
        params.tenantId,
        params.purchase.make,
      ),
    },
  });
  if (flipped.count === 0) {
    throw vinInStockException(params.existing.id);
  }
  await recordPreviousOwnerHelper(params);
  // Dealer stock has no owner: the previous owner's OWNER party ends with the stock intake.
  await setOwnerInTx(
    params.tx,
    {
      ...partyWriteContext(params.tenantId),
      clearedCustomFields: params.clearedCustomFields,
    },
    params.existing.id,
    null,
    VehicleRecordSource.MANUAL,
    undefined,
    params.keepPartyIds,
  );
}

/** Keeps what the intake is about to clear or replace, for a later cancellation (AUT-3576, AUT-4446). */
async function recordPreviousOwnerHelper({
  tx,
  tenantId,
  existing,
  purchase,
}: UpdateStockVehicleParams): Promise<void> {
  const vehicle = await tx.vehicle.findFirst({
    where: { id: existing.id, tenant_id: tenantId },
    select: { customer_id: true },
  });
  await tx.vehiclePurchase.updateMany({
    where: { id: purchase.id, tenant_id: tenantId, site_id: purchase.site_id },
    data: {
      previous_owner_customer_id: vehicle?.customer_id ?? null,
      previous_plate: existing.plate,
    },
  });
}

export interface ExecuteDraftUpdateParams {
  tx: Prisma.TransactionClient;
  id: string;
  tenantId: string;
  purchase: { site_id: string | null; updatedAt: Date };
  targetSiteId?: string;
  isRetargeting: boolean;
  expectedSiteId?: string;
  data: Prisma.VehiclePurchaseUncheckedUpdateManyInput;
}

export async function executeDraftUpdateTx(
  params: ExecuteDraftUpdateParams,
): Promise<Prisma.VehiclePurchaseGetPayload<{
  include: { customer: true };
}> | null> {
  if (params.isRetargeting) {
    await lockSitesAndAssertActive(
      params.tx,
      params.tenantId,
      [params.purchase.site_id, params.targetSiteId].filter((s): s is string =>
        Boolean(s),
      ),
    );
  }

  const updated = await params.tx.vehiclePurchase.updateMany({
    where: {
      id: params.id,
      tenant_id: params.tenantId,
      status: VehiclePurchaseStatus.DRAFT,
      updatedAt: params.purchase.updatedAt,
      site_id: params.purchase.site_id,
      ...(params.expectedSiteId ? { site_id: params.expectedSiteId } : {}),
    },
    data: params.data,
  });

  if (updated.count === 0) {
    if (params.isRetargeting) {
      throw new ConflictException({
        code: 'VEHICLE_PURCHASE_CHANGED',
        message:
          'Vehicle purchase state or site changed concurrently. Please refresh.',
      });
    }
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_NOT_DRAFT',
      message: 'Only DRAFT purchases can be updated',
    });
  }

  return params.tx.vehiclePurchase.findFirst({
    where: {
      id: params.id,
      tenant_id: params.tenantId,
      site_id: params.targetSiteId ?? params.purchase.site_id,
    },
    include: { customer: true },
  });
}

export async function validateRetargetingSiteAndLot(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantContext: TenantContextService,
  tenantId: string,
  targetSiteId: string,
  locationId?: string | null,
): Promise<void> {
  await assertActiveTargetSiteMembership(
    prisma,
    tenantContext,
    tenantId,
    targetSiteId,
  );

  if (!locationId) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_LOT_SITE_MISMATCH',
      message: 'Destination lot must belong to target site',
    });
  }

  const loc = await prisma.storageLocation.findFirst({
    where: {
      id: locationId,
      tenant_id: tenantId,
      site_id: targetSiteId,
    },
    select: { site_id: true, type: true },
  });
  validateRetargetingLot(loc, targetSiteId);
}

export async function createNewStockVehicleHelper(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchase: Prisma.VehiclePurchaseGetPayload<object>,
  vin: string | null,
): Promise<string> {
  const stockData = buildLotStockPayload(purchase, null);
  try {
    const created = await tx.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin,
        ...stockData,
        make_brand_id: await resolveVehicleMakeBrandId(
          tx,
          tenantId,
          stockData.make,
        ),
      },
    });
    return created.id;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      // The failed statement aborted the transaction: no further query may run on `tx`.
      throw new ConflictException({
        code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
        message: 'VIN is already in dealer stock',
      });
    }
    throw error;
  }
}

export async function resolveReceiveLocationIdHelper(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchase: { site_id: string | null; location_id: string | null },
): Promise<string | null> {
  if (!purchase.site_id) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_SITE_REQUIRED',
      message: 'Vehicle purchase site ownership is required before receipt',
    });
  }

  const requestedLot = purchase.location_id
    ? await tx.storageLocation.findFirst({
        where: {
          id: purchase.location_id,
          tenant_id: tenantId,
          site_id: purchase.site_id,
          type: LocationType.vehicle_lot,
          deletedAt: null,
        },
        select: { id: true },
      })
    : null;
  if (purchase.location_id && !requestedLot) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_LOT_INVALID',
      message: 'Vehicle purchase location must be a vehicle lot on its site',
    });
  }
  if (requestedLot) {
    return requestedLot.id;
  }

  const defaultLot = await tx.storageLocation.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: purchase.site_id,
      type: LocationType.vehicle_lot,
      is_system: false,
      deletedAt: null,
    },
    select: { id: true },
    orderBy: [{ is_system: 'asc' }, { code: 'asc' }],
  });
  if (!defaultLot) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_LOT_REQUIRED',
      message: 'A vehicle lot is required before receiving the purchase',
    });
  }
  return defaultLot.id;
}

export async function validatePurchaseForReceiptHelper(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
): Promise<Prisma.VehiclePurchaseGetPayload<object>> {
  const guarded = await tx.vehiclePurchase.updateMany({
    where: {
      id,
      tenant_id: tenantId,
      site_id: siteId,
      status: VehiclePurchaseStatus.DRAFT,
    },
    data: {
      status: VehiclePurchaseStatus.RECEIVED,
      received_at: new Date(),
    },
  });
  if (guarded.count === 0) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_NOT_DRAFT',
      message: 'Purchase is not in DRAFT status',
    });
  }

  const purchase = await tx.vehiclePurchase.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
  });
  if (!purchase) {
    throw new NotFoundException({
      code: 'VEHICLE_PURCHASE_NOT_FOUND',
      message: `Vehicle purchase ${id} not found`,
    });
  }
  return purchase;
}

export async function upsertLotVehicleHelper(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchase: Prisma.VehiclePurchaseGetPayload<object>,
  confirmStockDataOverwrite?: boolean,
  keepPartyIds?: string[],
  clearedCustomFields?: ClearedCustomFieldDto[],
): Promise<string> {
  const locationId = await resolveReceiveLocationIdHelper(
    tx,
    tenantId,
    purchase,
  );
  const purchaseWithLot = { ...purchase, location_id: locationId };
  const vin = normalizeVehicleIdentityValueOrNull(purchase.vin);
  if (!vin) {
    return createNewStockVehicleHelper(tx, tenantId, purchaseWithLot, null);
  }

  const existing = await tx.vehicle.findFirst({
    where: { tenant_id: tenantId, vin },
  });
  if (!existing) {
    return createNewStockVehicleHelper(tx, tenantId, purchaseWithLot, vin);
  }

  await updateExistingStockVehicleHelper({
    tx,
    tenantId,
    existing,
    purchase: purchaseWithLot,
    vin,
    confirmStockDataOverwrite,
    keepPartyIds,
    clearedCustomFields,
  });
  return existing.id;
}

export function buildVehiclePurchaseQuery(
  tenantId: string,
  siteId: string | string[],
  search?: string,
  status?: VehiclePurchaseStatus,
): Prisma.VehiclePurchaseWhereInput {
  const trimmed = search?.trim();
  const siteFilter = Array.isArray(siteId) ? { in: siteId } : siteId;
  return {
    tenant_id: tenantId,
    site_id: siteFilter,
    ...(status ? { status } : {}),
    ...(trimmed
      ? {
          OR: [
            { vin: { contains: trimmed, mode: 'insensitive' } },
            { make: { contains: trimmed, mode: 'insensitive' } },
            { model: { contains: trimmed, mode: 'insensitive' } },
            { purchase_number: { contains: trimmed, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

export function buildVehiclePurchasePaginationMeta(
  total: number,
  page: number,
  limit: number,
) {
  const totalPages = Math.ceil(total / limit);
  return {
    total,
    page,
    limit,
    totalPages,
    pageSize: limit,
    pageCount: totalPages,
  };
}

export function buildVehiclePurchaseCreateData(
  tenantId: string,
  siteId: string,
  purchaseNumber: string,
  dto: CreateVehiclePurchaseDto,
): Prisma.VehiclePurchaseUncheckedCreateInput {
  return {
    tenant_id: tenantId,
    site_id: siteId,
    purchase_number: purchaseNumber,
    seller_type: dto.seller_type,
    vendor_id:
      dto.seller_type === VehiclePurchaseSellerType.VENDOR
        ? dto.vendor_id
        : null,
    customer_id:
      dto.seller_type === VehiclePurchaseSellerType.CUSTOMER
        ? dto.customer_id
        : null,
    acquisition_kind: VehicleAcquisitionKind.DIRECT,
    vin: normalizeVehicleIdentityValueOrNull(dto.vin),
    make: dto.make,
    model: dto.model,
    year: dto.year,
    engine_code: dto.engine_code,
    plate: dto.plate,
    color: dto.color,
    mileage: dto.mileage,
    key_number: dto.key_number,
    registration_certificate_no: dto.registration_certificate_no,
    pickerl_valid_until: dto.pickerl_valid_until,
    ...registrationDataFromDto(dto),
    purchase_price: new Prisma.Decimal(dto.purchase_price),
    location_id: dto.location_id,
    tax_basis: dto.tax_basis,
    seller_invoice_number: dto.seller_invoice_number,
    inventory_role: dto.inventory_role,
    contained_nova_amount: dto.contained_nova_amount,
  };
}

export function assertValidCreateLocation(
  loc: { site_id: string; type: LocationType } | null,
  siteId: string,
): void {
  if (!loc || loc.site_id !== siteId || loc.type !== LocationType.vehicle_lot) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_STOCK_LOCATION_SITE_MISMATCH',
      message: 'Location does not belong to the active site',
    });
  }
}

export function assertCanDeletePurchase(
  purchase: { status: VehiclePurchaseStatus } | null,
  ledgerCount: number,
  id: string,
): void {
  if (!purchase) {
    throw new NotFoundException({
      code: 'VEHICLE_PURCHASE_NOT_FOUND',
      message: `Vehicle purchase ${id} not found`,
    });
  }
  if (purchase.status !== VehiclePurchaseStatus.DRAFT) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_DELETE_NOT_DRAFT',
      message: 'Only DRAFT purchases can be deleted',
    });
  }
  if (ledgerCount > 0) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_HAS_LEDGER_ENTRIES',
      message:
        'Vehicle purchase cannot be deleted because ledger entries exist',
    });
  }
}

export function formatPurchaseNumber(
  prefix: string,
  nextNumber: number,
): string {
  return `${prefix}${String(nextNumber - 1).padStart(4, '0')}`;
}

export async function assertTenantPurchaseRefs(
  prisma: Pick<PrismaService, 'vendor' | 'customer' | 'storageLocation'>,
  tenantId: string,
  refs: {
    vendor_id?: string | null;
    customer_id?: string | null;
    location_id?: string | null;
  },
  siteId: string,
): Promise<void> {
  if (refs.vendor_id) {
    await assertTenantVendorExists(prisma, tenantId, refs.vendor_id);
  }
  if (refs.customer_id) {
    await assertTenantCustomerExists(prisma, tenantId, refs.customer_id);
  }
  if (refs.location_id) {
    await assertTenantStorageLocationExists(
      prisma,
      tenantId,
      siteId,
      refs.location_id,
    );
  }
}

export interface ExecuteReceivePurchaseParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  id: string;
  confirmStockDataOverwrite?: boolean;
  keepPartyIds?: string[];
  clearedCustomFields?: ClearedCustomFieldDto[];
  appendLedger: (params: {
    vehicleId: string;
    entryType: VehicleLedgerEntryType;
    amount: Prisma.Decimal;
    vehiclePurchaseId: string;
    keepStockCost?: boolean;
    notes?: string;
  }) => Promise<unknown>;
}

/** AUT-3579: a purchase from a business is only completed with its tax type; a private one is margin. */
async function withPurchaseTaxAnswer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchase: Prisma.VehiclePurchaseGetPayload<object>,
) {
  const customer = purchase.customer_id
    ? await tx.customer.findFirst({
        where: { id: purchase.customer_id, tenant_id: tenantId },
        select: { type: true },
      })
    : null;
  const tax_basis = assertPurchaseTaxAnswer({
    ...purchase,
    customer_type: customer?.type ?? null,
  });
  return { ...purchase, tax_basis };
}

export async function executeReceivePurchaseTx(
  params: ExecuteReceivePurchaseParams,
): Promise<Prisma.VehiclePurchaseGetPayload<object>> {
  const draft = await params.tx.vehiclePurchase.findFirst({
    where: {
      id: params.id,
      tenant_id: params.tenantId,
      site_id: params.siteId,
    },
    select: { site_id: true },
  });
  if (!draft) {
    throw new NotFoundException({
      code: 'VEHICLE_PURCHASE_NOT_FOUND',
      message: `Vehicle purchase ${params.id} not found`,
    });
  }
  const persistedSiteId = assertPersistedSiteId(
    draft.site_id,
    'Vehicle purchase site ownership is required',
  );
  await lockSitesAndAssertActive(params.tx, params.tenantId, [persistedSiteId]);

  const received = await validatePurchaseForReceiptHelper(
    params.tx,
    params.tenantId,
    params.id,
    persistedSiteId,
  );
  if (received.acquisition_kind !== VehicleAcquisitionKind.TRADE_IN) {
    assertPurchaseIdentityForReceipt(received);
  }
  // Inside the transaction: a refused answer leaves the purchase a draft.
  const purchase = await withPurchaseTaxAnswer(
    params.tx,
    params.tenantId,
    received,
  );
  const vehicleId = await upsertLotVehicleHelper(
    params.tx,
    params.tenantId,
    // AUT-4602: a trade-in comes into stock with the mileage it arrived with.
    { ...purchase, mileage: purchase.arrival_mileage ?? purchase.mileage },
    params.confirmStockDataOverwrite,
    params.keepPartyIds,
    params.clearedCustomFields,
  );
  // AUT-4240: the excess over the actual value is cost of the car, but no purchase price for the margin VAT.
  const value = splitTradeInValue(
    purchase.purchase_price,
    purchase.trade_in_actual_value,
  );
  await params.appendLedger({
    vehicleId,
    entryType: VehicleLedgerEntryType.PURCHASE,
    amount: value.taxPrice,
    vehiclePurchaseId: purchase.id,
  });
  if (value.excess.gt(0)) {
    await params.appendLedger({
      vehicleId,
      entryType: VehicleLedgerEntryType.ADJUSTMENT,
      amount: value.excess,
      vehiclePurchaseId: purchase.id,
      // The stock cost already holds the agreed amount.
      keepStockCost: true,
      notes: 'Trade-in value above the actual value (AUT-4240)',
    });
  }
  return linkPurchaseToVehicleHelper({
    tx: params.tx,
    tenantId: params.tenantId,
    siteId: persistedSiteId,
    purchaseId: purchase.id,
    vehicleId,
    taxBasis: purchase.tax_basis,
    payableDueDate: payableDueDate(
      new Date(),
      purchase.vendor_id
        ? await params.tx.vendor.findFirst({
            where: { id: purchase.vendor_id, tenant_id: params.tenantId },
            select: { payment_term_days: true },
          })
        : null,
    ),
  });
}

export async function executeCancelDraftPurchase(
  prisma: Pick<PrismaService, 'vehiclePurchase'>,
  tenantId: string,
  siteId: string,
  id: string,
): Promise<void> {
  const result = await prisma.vehiclePurchase.updateMany({
    where: {
      id,
      tenant_id: tenantId,
      site_id: siteId,
      status: VehiclePurchaseStatus.DRAFT,
    },
    data: { status: VehiclePurchaseStatus.CANCELLED },
  });
  if (result.count === 0) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_CANCEL_NOT_DRAFT',
      message: 'Only DRAFT purchases can be cancelled',
    });
  }
}

export async function executeDeleteDraftPurchase(
  prisma: Pick<PrismaService, 'vehiclePurchase'>,
  tenantId: string,
  id: string,
): Promise<void> {
  const result = await prisma.vehiclePurchase.deleteMany({
    where: { id, tenant_id: tenantId, status: VehiclePurchaseStatus.DRAFT },
  });
  if (result.count === 0) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_DELETE_NOT_DRAFT',
      message: 'Only DRAFT purchases can be deleted',
    });
  }
}

export async function generateNextVehiclePurchaseNumber(
  prisma: Pick<PrismaService, '$transaction'>,
  tenantId: string,
  year = new Date().getFullYear(),
): Promise<string> {
  return prisma.$transaction((tx: Prisma.TransactionClient) =>
    nextVehiclePurchaseNumberInTx(tx, tenantId, year),
  );
}

/** The same number for a caller that already holds a transaction. */
export async function nextVehiclePurchaseNumberInTx(
  tx: Prisma.TransactionClient,
  tenantId: string,
  year = new Date().getFullYear(),
): Promise<string> {
  await tx.financeSettings.upsert({
    where: { tenant_id: tenantId },
    update: {},
    create: {
      tenant_id: tenantId,
      workshop_order_prefix: 'WO-{YYYY}-',
      vehicle_purchase_prefix: 'VP-{YYYY}-',
    },
  });
  const settings = await tx.financeSettings.update({
    where: { tenant_id: tenantId },
    data: { next_vehicle_purchase_number: { increment: 1 } },
    select: { next_vehicle_purchase_number: true },
  });
  return formatPurchaseNumber(
    `VP-${year}-`,
    settings.next_vehicle_purchase_number,
  );
}

export interface ExecuteCreatePurchaseFlowParams {
  prisma: PrismaService;
  tenantId: string;
  siteId: string;
  dto: CreateVehiclePurchaseDto;
  purchaseNumber?: string;
}

export async function executeCreatePurchaseFlow(
  params: ExecuteCreatePurchaseFlowParams,
) {
  assertSeller(params.dto);
  await assertTenantPurchaseRefs(
    params.prisma,
    params.tenantId,
    params.dto,
    params.siteId,
  );

  if (params.dto.location_id) {
    const loc = await params.prisma.storageLocation.findFirst({
      where: {
        id: params.dto.location_id,
        tenant_id: params.tenantId,
        site_id: params.siteId,
      },
      select: { site_id: true, type: true },
    });
    assertValidCreateLocation(loc, params.siteId);
  }

  await assertVinNotInStock(params.prisma, params.tenantId, params.dto.vin);

  const purchaseNumber =
    params.purchaseNumber ??
    (await generateNextVehiclePurchaseNumber(params.prisma, params.tenantId));

  return params.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await lockSitesAndAssertActive(tx, params.tenantId, [params.siteId]);
    return tx.vehiclePurchase.create({
      data: buildVehiclePurchaseCreateData(
        params.tenantId,
        params.siteId,
        purchaseNumber,
        params.dto,
      ),
    });
  });
}

export async function executeFindAllPurchases(
  prisma: Pick<PrismaService, 'vehiclePurchase'>,
  tenantId: string,
  siteId: string,
  page = 1,
  limit = 25,
  search?: string,
) {
  const where: Prisma.VehiclePurchaseWhereInput = {
    ...buildVehiclePurchaseQuery(tenantId, siteId, search),
    site_id: siteId,
  };
  const [data, total] = await Promise.all([
    prisma.vehiclePurchase.findMany({
      where,
      orderBy: withIdTieBreak({ createdAt: 'desc' }),
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.vehiclePurchase.count({ where }),
  ]);
  return {
    data,
    meta: buildVehiclePurchasePaginationMeta(total, page, limit),
  };
}

export async function executeFindOnePurchase(
  prisma: Pick<PrismaService, 'vehiclePurchase'>,
  tenantId: string,
  authorizedSiteIds: string[],
  id: string,
) {
  const purchase = await prisma.vehiclePurchase.findFirst({
    where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
    include: { customer: true },
  });
  if (!purchase) {
    throw new NotFoundException({
      code: 'VEHICLE_PURCHASE_NOT_FOUND',
      message: `Vehicle purchase ${id} not found`,
    });
  }
  return purchase;
}

export interface ExecuteDraftUpdateFlowParams {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  tenantId: string;
  siteId: string;
  id: string;
  purchase: Prisma.VehiclePurchaseGetPayload<{ include: { customer: true } }>;
  dto: PatchVehiclePurchaseDto;
}

export async function executeDraftUpdateFlow(
  params: ExecuteDraftUpdateFlowParams,
) {
  const targetSiteId = params.dto.siteId ?? params.dto.site_id;
  const isRetargeting =
    targetSiteId !== undefined && targetSiteId !== params.purchase.site_id;

  assertDraftUpdatePreconditions(params.purchase, params.dto, isRetargeting);

  if (isRetargeting) {
    await validateRetargetingSiteAndLot(
      params.prisma,
      params.tenantContext,
      params.tenantId,
      targetSiteId,
      params.dto.location_id,
    );
  }

  assertSeller(resolveSellerValidationTarget(params.dto, params.purchase));
  await assertTenantPurchaseRefs(
    params.prisma,
    params.tenantId,
    {
      vendor_id: params.dto.vendor_id,
      customer_id: params.dto.customer_id,
      location_id: params.dto.location_id,
    },
    targetSiteId ?? params.siteId,
  );

  if (params.dto.vin !== undefined) {
    await assertVinNotInStock(params.prisma, params.tenantId, params.dto.vin);
  }

  const data = prepareDraftUpdateData(params.dto);
  if (isRetargeting) {
    data.site_id = targetSiteId;
  }

  return params.prisma.$transaction((tx: Prisma.TransactionClient) =>
    executeDraftUpdateTx({
      tx,
      id: params.id,
      tenantId: params.tenantId,
      purchase: params.purchase,
      targetSiteId,
      isRetargeting,
      expectedSiteId: params.dto.expectedSiteId,
      data,
    }),
  );
}

export async function executeRemovePurchaseFlow(
  prisma: Pick<PrismaService, 'vehiclePurchase' | 'vehicleLedgerEntry'>,
  tenantId: string,
  siteId: string,
  id: string,
) {
  const purchase = await prisma.vehiclePurchase.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    select: { id: true, status: true },
  });
  const ledgerCount = await prisma.vehicleLedgerEntry.count({
    where: { tenant_id: tenantId, vehicle_purchase_id: id },
  });
  assertCanDeletePurchase(purchase, ledgerCount, id);
  await executeDeleteDraftPurchase(prisma, tenantId, id);
  return { id };
}
