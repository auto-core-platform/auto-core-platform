import { assertNotWalkInCustomer } from '../customer/walk-in-customer.js';
import { DEALER_INVENTORY_ROLES } from '../site/site.constants.js';
import { resolveVehicleMakeBrandId } from '../vehicle/vehicle-make-brand.js';
import { UNKNOWN_VEHICLE_YEAR } from '../vehicle/vehicle-incomplete.util.js';
import {
  normalizePlate,
  withPlateNormalized,
} from '../vehicle/vehicle-plate.util.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleInventoryRole,
  VehicleRecordSource,
  VehicleStockStatus,
} from '@prisma/client';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizeMatchVatId } from '../customer/customer-match.util.js';
import { findStoredPhone } from '../customer/customer-phones.js';
import {
  findCompanyIdentityMatch,
  findIntakeCustomerMatch,
} from './workshop-intake-customer-match.helpers.js';
import { customerNameWithContact } from '../common/format/customer-name.js';
import { createIntakeCustomer } from './workshop-intake-customer-create.helpers.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { lockRegisterIntake } from './workshop-register-lock.js';
import {
  VEHICLE_IDENTITY_RESET,
  normalizeVehicleIdentityValue,
  assertVehicleVin,
  normalizeVehicleVin,
  stripVehicleIdentityResolutionState,
} from '../vehicle/vehicle-identity.util.js';

export interface UpdateExistingIntakeVehicleParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  existingVehicle: {
    id: string;
    plate: string | null;
    identity_resolution_generation: string | null;
    identity_resolution_token: string | null;
  };
  dto: RegisterIntakeDto;
  customerId: string;
  vin: string | null;
}

export interface CreateNewIntakeVehicleParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  dto: RegisterIntakeDto;
  customerId: string;
  vin: string | null;
}

export function validateStockPrepVehicle(vehicle: {
  inventory_role?: VehicleInventoryRole | null;
  stock_status?: VehicleStockStatus | null;
}): void {
  const dealerRoles: readonly (string | null | undefined)[] =
    DEALER_INVENTORY_ROLES;
  if (!dealerRoles.includes(vehicle.inventory_role)) {
    throw new BadRequestException('Stock prep requires a dealer-stock vehicle');
  }
  const isStockStatusValid =
    vehicle.stock_status === VehicleStockStatus.IN_STOCK ||
    vehicle.stock_status === VehicleStockStatus.RESERVED;
  if (!isStockStatusValid) {
    throw new BadRequestException(
      'Stock prep requires the vehicle to be in stock',
    );
  }
}

export async function updateExistingIntakeVehicle(
  params: UpdateExistingIntakeVehicleParams,
) {
  const { tx, tenantId, existingVehicle, dto, customerId, vin } = params;
  // A blank plate never wipes the stored one (VIN-only intake of a known vehicle).
  const newPlate = dto.plate?.trim() ? dto.plate : undefined;
  const identityChanged =
    newPlate !== undefined &&
    normalizeVehicleIdentityValue(existingVehicle.plate) !==
      normalizeVehicleIdentityValue(newPlate);
  const updated = await tx.vehicle.updateMany({
    where: {
      id: existingVehicle.id,
      tenant_id: tenantId,
      vin,
      plate: existingVehicle.plate,
      identity_resolution_generation:
        existingVehicle.identity_resolution_generation ?? null,
      identity_resolution_token:
        existingVehicle.identity_resolution_token ?? null,
    },
    data: withPlateNormalized({
      plate: newPlate,
      ...(identityChanged
        ? { ...VEHICLE_IDENTITY_RESET, identity_resolution_token: null }
        : {}),
    }),
  });

  if (updated.count === 0) {
    throw new ConflictException(
      'Vehicle VIN or plate changed while registering intake; please retry',
    );
  }
  await setOwnerInTx(
    tx,
    partyWriteContext(tenantId),
    existingVehicle.id,
    customerId,
    VehicleRecordSource.MANUAL,
  );

  const vehicle = await tx.vehicle.findFirst({
    where: { id: existingVehicle.id, tenant_id: tenantId },
    include: { customer: true },
  });
  if (!vehicle) {
    throw new NotFoundException(`Vehicle ${existingVehicle.id} not found`);
  }
  return stripVehicleIdentityResolutionState(vehicle);
}

export async function createNewIntakeVehicle(
  params: CreateNewIntakeVehicleParams,
) {
  const { tx, tenantId, dto, customerId, vin } = params;
  let created: { id: string };
  try {
    created = await tx.vehicle.create({
      data: withPlateNormalized({
        tenant_id: tenantId,
        vin,
        plate: dto.plate?.trim() ? dto.plate : null,
        make: dto.make,
        make_brand_id: await resolveVehicleMakeBrandId(tx, tenantId, dto.make),
        model: dto.model,
        year: dto.year ?? UNKNOWN_VEHICLE_YEAR,
      }),
      select: { id: true },
    });
  } catch (error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(
        'Vehicle was created by another intake; please retry',
      );
    }
    throw error;
  }
  await setOwnerInTx(
    tx,
    partyWriteContext(tenantId),
    created.id,
    customerId,
    VehicleRecordSource.MANUAL,
  );
  const vehicle = await tx.vehicle.findFirst({
    where: { id: created.id, tenant_id: tenantId },
    include: { customer: true },
  });
  if (!vehicle) {
    throw new NotFoundException(`Vehicle ${created.id} not found`);
  }
  return stripVehicleIdentityResolutionState(vehicle);
}

/**
 * The vehicle an intake refers to: matched by VIN when given; without a VIN by the normalized plate
 * (a walk-in without registration papers), tenant-scoped.
 */
async function findExistingIntakeVehicle<S extends Prisma.VehicleSelect>(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
  select: S,
) {
  const vin = normalizeVehicleVin(dto.vin);
  if (vin !== null) {
    return prisma.vehicle.findFirst({
      where: { tenant_id: tenantId, vin },
      select,
    });
  }
  const plateNormalized = normalizePlate(dto.plate);
  if (plateNormalized === null) {
    return null;
  }
  return prisma.vehicle.findFirst({
    where: { tenant_id: tenantId, plate_normalized: plateNormalized },
    orderBy: { updatedAt: 'desc' },
    select,
  });
}

export async function resolveIntakeVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
  customerId: string,
) {
  const existingVehicle = await findExistingIntakeVehicle(tx, tenantId, dto, {
    id: true,
    vin: true,
    plate: true,
    identity_resolution_generation: true,
    identity_resolution_token: true,
  });

  if (existingVehicle) {
    return updateExistingIntakeVehicle({
      tx,
      tenantId,
      existingVehicle,
      dto,
      customerId,
      vin: existingVehicle.vin,
    });
  }

  return createNewIntakeVehicle({
    tx,
    tenantId,
    dto,
    customerId,
    vin: normalizeVehicleVin(dto.vin),
  });
}

const EMAIL_MATCH_CODE = 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH';

interface EmailMatchCandidate {
  id: string;
  type?: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
  phone: string | null;
  further_phones: unknown;
  email?: string | null;
  vat_id?: string | null;
}

/** A typed UID that differs from the stored one must never be dropped silently (AUT-3925). */
function keepsTypedVatId(
  customer: EmailMatchCandidate,
  dto: RegisterIntakeDto,
): boolean {
  const typed = normalizeMatchVatId(dto.vatId);
  return typed === null || typed === normalizeMatchVatId(customer.vat_id);
}

function sameText(a: string | null | undefined, b: string | null | undefined) {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

function isSameCustomerName(
  customer: EmailMatchCandidate,
  dto: RegisterIntakeDto,
): boolean {
  // AUT-3925: a company is only itself; the driver's own private record with this email is not it.
  if (dto.customerType === 'COMPANY') {
    return (
      customer.type === 'COMPANY' &&
      sameText(customer.company_name, dto.companyName) &&
      keepsTypedVatId(customer, dto)
    );
  }
  return (
    sameText(customer.first_name, dto.firstName) &&
    sameText(customer.last_name, dto.lastName)
  );
}

/** An existing customer matches by email (AUT-1943), phone or name (AUT-1945): the client must pick explicitly. */
function matchConflict(
  customer: EmailMatchCandidate,
  typedPhone: string | undefined,
  emailMatch = false,
): ConflictException {
  // The number that matched, else the preferred one (AUT-4905).
  const phone = findStoredPhone(customer, typedPhone) ?? customer.phone;
  return new ConflictException({
    code: EMAIL_MATCH_CODE,
    message: 'A matching customer already exists.',
    candidateCustomerId: customer.id,
    candidateName: customerNameWithContact(customer),
    // Only set when the typed email belongs to the candidate (AUT-2403): phone and name matches leave it out.
    ...(emailMatch ? { candidateEmailMatch: true } : {}),
    ...(phone ? { candidatePhone: phone } : {}),
  });
}

/** The one email holder with the same name is reused; anything else needs an explicit choice (AUT-1943, AUT-4311). */
async function resolveEmailOwner(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
): Promise<string | undefined> {
  if (!dto.email || dto.createNewCustomer) {
    return undefined;
  }
  const holders = await prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      email: { equals: dto.email, mode: 'insensitive' },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    omit: { further_phones: false },
  });
  const sameName = holders.filter((holder) => isSameCustomerName(holder, dto));
  if (sameName.length === 1) {
    return sameName[0].id;
  }
  const offered = sameName[0] ?? holders[0];
  if (offered) {
    throw matchConflict(offered, dto.phone, true);
  }
  return undefined;
}

/**
 * AUT-3925: a company that exists by UID or name is named before whoever holds the typed email. It is reused without
 * asking only when it holds that email itself and name and UID agree.
 */
async function resolveCompanyOwner(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
): Promise<string | undefined> {
  if (dto.customerType !== 'COMPANY' || dto.createNewCustomer) {
    return undefined;
  }
  const match = await findCompanyIdentityMatch(prisma, tenantId, dto);
  if (!match) {
    return undefined;
  }
  const holdsEmail =
    Boolean(dto.email) && sameText(match.email, dto.email ?? '');
  if (holdsEmail && isSameCustomerName(match, dto)) {
    return match.id;
  }
  throw matchConflict(match, dto.phone, holdsEmail);
}

export async function computeCustomerId(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
): Promise<string> {
  if (dto.customerId) {
    const exists = await prisma.customer.findFirst({
      where: { id: dto.customerId, tenant_id: tenantId },
    });
    if (!exists) {
      throw new NotFoundException(`Customer ${dto.customerId} not found`);
    }
    // AUT-3368: a vehicle never belongs to the system customer of counter sales.
    assertNotWalkInCustomer(exists);
    return dto.customerId;
  }

  const existingId =
    (await resolveCompanyOwner(prisma, tenantId, dto)) ??
    (await resolveEmailOwner(prisma, tenantId, dto));
  if (existingId) {
    return existingId;
  }
  if (!dto.createNewCustomer) {
    const match = await findIntakeCustomerMatch(prisma, tenantId, dto);
    if (match) {
      throw matchConflict(match, dto.phone);
    }
  }

  return createIntakeCustomer(prisma, tenantId, dto);
}

/** Same owner and same (or no) plate: nothing would change, so there is nothing to confirm. */
function intakeChangesNothing(
  existing: { customer_id: string | null; plate: string | null },
  dto: RegisterIntakeDto,
): boolean {
  if (dto.customerId === undefined || dto.customerId !== existing.customer_id) {
    return false;
  }
  const plate = normalizePlate(dto.plate);
  return plate === null || plate === normalizePlate(existing.plate);
}

/**
 * An existing vehicle with this VIN (or, without a VIN, this plate) is never handed to another customer or re-plated silently:
 * without `confirmOwnerChange` the caller gets a 409 that names the vehicle and its owner.
 */
export async function assertIntakeVinFreeOrConfirmed(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: RegisterIntakeDto,
): Promise<void> {
  if (dto.confirmOwnerChange === true) {
    return;
  }
  const existing = await findExistingIntakeVehicle(prisma, tenantId, dto, {
    id: true,
    plate: true,
    make: true,
    model: true,
    customer_id: true,
    customer: {
      select: {
        id: true,
        type: true,
        company_name: true,
        first_name: true,
        last_name: true,
      },
    },
  });
  if (!existing) {
    return;
  }
  if (intakeChangesNothing(existing, dto)) {
    return;
  }
  throw new ConflictException({
    code: 'VEHICLE_ALREADY_EXISTS',
    message: 'A vehicle with this VIN or plate already exists.',
    vehicleId: existing.id,
    plate: existing.plate ?? '',
    make: existing.make,
    model: existing.model,
    ownerName: existing.customer
      ? customerNameWithContact(existing.customer)
      : '',
    ownerCustomerId: existing.customer?.id ?? '',
  });
}

export async function executeRegisterIntake(
  prisma: PrismaService,
  tenantId: string,
  dto: RegisterIntakeDto,
) {
  assertVehicleVin(dto.vin, dto.year);
  // Check and writes share one locked transaction (AUT-4016); a refused vehicle leaves no orphan customer.
  return prisma.$transaction(async (tx) => {
    await lockRegisterIntake(tx, tenantId, dto);
    await assertIntakeVinFreeOrConfirmed(tx, tenantId, dto);
    const customerId = await computeCustomerId(tx, tenantId, dto);
    return resolveIntakeVehicle(tx, tenantId, dto, customerId);
  });
}
