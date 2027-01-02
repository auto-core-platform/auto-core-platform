import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehiclePartyRole,
  VehicleRecordSource,
  type VehicleParty,
} from '@prisma/client';
import {
  VEHICLE_PARTY_RULE_CODES,
  findPartyConflict,
  isActiveOn,
  selectActiveOwner,
  validatePartyShape,
  type PartyInterval,
  type PartyRuleViolation,
} from './vehicle-party.rules.js';
import { writeSameDayOwnerAudit } from './vehicle-party-audit.js';
import {
  HAND_OVER_PARTY_ROLES,
  handOverPartiesInTx,
} from './vehicle-party-handover.js';
import { dateToDay, dayToDate } from './vehicle-party-date.util.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { isDealerStock } from '../vehicle-stock/vehicle-in-stock.js';
import { applyOwnerChange } from './vehicle-owner-change.js';
import type { ClearedCustomFieldDto } from './dto/cleared-custom-field.dto.js';

/**
 * Every write here runs inside the caller's transaction and starts with a row lock on the
 * vehicle, so the overlap check and the main-contact sync see a timeline nobody else is editing.
 */
export type PartyWriteContext = {
  tenantId: string;
  /** `YYYY-MM-DD` day in the workshop's time zone. */
  today: string;
  /** The car leaves dealer stock in this transaction (sale), so whoever takes it replaces the stock. */
  leavingStock?: boolean;
  /** Migration cutover day. Only the importer sets it. */
  cutover?: string;
  /** AUT-4283: custom field keys written in the same save; a change of owner keeps them. */
  keepCustomFieldKeys?: readonly string[];
  /** AUT-4284: receives the custom fields a change of owner cleared. */
  clearedCustomFields?: ClearedCustomFieldDto[];
};

export function partyWriteContext(tenantId: string): PartyWriteContext {
  return { tenantId, today: viennaIsoDay(new Date()) };
}

export type NewParty = {
  customer_id: string;
  role: VehiclePartyRole;
  valid_from: string | null;
  valid_to: string | null;
  notes: string | null;
  source: VehicleRecordSource;
};

export function toPartyInterval(
  row: VehicleParty,
): PartyInterval & { id: string } {
  return {
    id: row.id,
    role: row.role,
    customer_id: row.customer_id,
    valid_from: dateToDay(row.valid_from),
    valid_to: dateToDay(row.valid_to),
  };
}

export function violationToException(violation: PartyRuleViolation) {
  return new UnprocessableEntityException({
    code: violation.code,
    message: violation.message,
  });
}

function overlapException(candidate: PartyInterval) {
  return new ConflictException({
    code: VEHICLE_PARTY_RULE_CODES.OVERLAP,
    message: `${candidate.role} overlaps an existing party interval on this vehicle`,
  });
}

/**
 * Takes the per-vehicle write lock. A typed UPDATE holds the row lock until the transaction
 * ends, which serializes party writes the same way SELECT ... FOR UPDATE would, without raw SQL.
 */
export async function lockVehicleForPartyWrite(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<void> {
  const { count } = await tx.vehicle.updateMany({
    where: { id: vehicleId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  if (count === 0) {
    throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
  }
}

async function loadTimeline(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<VehicleParty[]> {
  return tx.vehicleParty.findMany({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

async function assertCustomerInTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
    select: { id: true },
  });
  if (!customer) {
    throw new NotFoundException(`Customer with ID ${customerId} not found`);
  }
}

async function createPartyRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
  input: NewParty,
): Promise<VehicleParty> {
  try {
    return await tx.vehicleParty.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        customer_id: input.customer_id,
        role: input.role,
        valid_from: dayToDate(input.valid_from),
        valid_to: dayToDate(input.valid_to),
        notes: input.notes,
        source: input.source,
      },
    });
  } catch (error) {
    // The partial unique index is the backstop for the service check above.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw overlapException({ ...input });
    }
    throw error;
  }
}

/** The main contact as stored; read under the vehicle lock and before the first write. */
async function loadMainContact(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<string | null> {
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { customer_id: true },
  });
  return vehicle?.customer_id ?? null;
}

/** An OWNER row that is active today became the main contact; that can replace an older one. */
async function applyOwnerRowChange(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  party: VehicleParty,
  previousCustomerId: string | null,
): Promise<void> {
  if (
    party.role !== VehiclePartyRole.OWNER ||
    !isActiveOn(toPartyInterval(party), ctx.today)
  ) {
    return;
  }
  await applyOwnerChange(tx, {
    tenantId: ctx.tenantId,
    vehicleId: party.vehicle_id,
    previousCustomerId,
    nextCustomerId: party.customer_id,
    keepKeys: ctx.keepCustomFieldKeys,
    cleared: ctx.clearedCustomFields,
  });
}

/** Overlap check, insert and main-contact sync. The vehicle row is already locked. */
async function insertLockedParty(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  input: NewParty,
): Promise<VehicleParty> {
  const existing = (await loadTimeline(tx, ctx.tenantId, vehicleId)).map(
    toPartyInterval,
  );
  if (findPartyConflict(existing, input)) {
    throw overlapException(input);
  }
  const created = await createPartyRow(tx, ctx.tenantId, vehicleId, input);
  if (
    created.role === VehiclePartyRole.OWNER &&
    isActiveOn(toPartyInterval(created), ctx.today)
  ) {
    await tx.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: ctx.tenantId },
      data: { customer_id: created.customer_id },
    });
  }
  return created;
}

export async function addPartyInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  input: NewParty,
): Promise<VehicleParty> {
  const violation = validatePartyShape(input, ctx);
  if (violation) {
    throw violationToException(violation);
  }
  await lockVehicleForPartyWrite(tx, ctx.tenantId, vehicleId);
  await assertCustomerInTenant(tx, ctx.tenantId, input.customer_id);
  const previous =
    input.role === VehiclePartyRole.OWNER
      ? await loadMainContact(tx, ctx.tenantId, vehicleId)
      : null;
  const created = await insertLockedParty(tx, ctx, vehicleId, input);
  await applyOwnerRowChange(tx, ctx, created, previous);
  return created;
}

/**
 * AUT-4623 "for all future orders": makes this customer the BILL_TO of the car from today. The running BILL_TO ends
 * today; one that started today has no day left to run, so it is re-pointed. BILL_TO outranks LEASING, so the lease
 * stays on the car. Orders are never touched.
 */
export async function setVehiclePayerInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  customerId: string,
): Promise<VehicleParty> {
  await lockVehicleForPartyWrite(tx, ctx.tenantId, vehicleId);
  await assertCustomerInTenant(tx, ctx.tenantId, customerId);
  const active = (await loadTimeline(tx, ctx.tenantId, vehicleId)).find(
    (row) =>
      row.role === VehiclePartyRole.BILL_TO &&
      isActiveOn(toPartyInterval(row), ctx.today),
  );
  if (active?.customer_id === customerId) {
    return active;
  }
  if (active && (dateToDay(active.valid_from) ?? '') >= ctx.today) {
    return tx.vehicleParty.update({
      where: { tenant_id_id: { tenant_id: ctx.tenantId, id: active.id } },
      data: {
        customer_id: customerId,
        valid_to: null,
        notes: null,
        source: VehicleRecordSource.MANUAL,
      },
    });
  }
  if (active) {
    await tx.vehicleParty.update({
      where: { tenant_id_id: { tenant_id: ctx.tenantId, id: active.id } },
      data: { valid_to: dayToDate(ctx.today) },
    });
  }
  return insertLockedParty(tx, ctx, vehicleId, {
    customer_id: customerId,
    role: VehiclePartyRole.BILL_TO,
    valid_from: ctx.today,
    valid_to: null,
    notes: null,
    source: VehicleRecordSource.MANUAL,
  });
}

/** Ends an open-ended party. Ending the owner never clears the main contact. */
export async function endPartyInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  partyId: string,
  validTo: string,
): Promise<VehicleParty> {
  await lockVehicleForPartyWrite(tx, ctx.tenantId, vehicleId);
  const party = await tx.vehicleParty.findFirst({
    where: { id: partyId, tenant_id: ctx.tenantId, vehicle_id: vehicleId },
  });
  if (!party) {
    throw new NotFoundException(`Vehicle party ${partyId} not found`);
  }
  if (party.valid_to !== null) {
    throw new ConflictException({
      code: VEHICLE_PARTY_RULE_CODES.ALREADY_ENDED,
      message: 'Only an open-ended party can be ended',
    });
  }
  const violation = validatePartyShape(
    { ...toPartyInterval(party), valid_to: validTo },
    ctx,
  );
  if (violation) {
    throw violationToException(violation);
  }
  return tx.vehicleParty.update({
    where: { tenant_id_id: { tenant_id: ctx.tenantId, id: party.id } },
    data: { valid_to: dayToDate(validTo) },
  });
}

/**
 * An OWNER that started today cannot end today (the interval would be empty). A manual one is a
 * same-day correction: it is re-pointed at the new customer, or withdrawn when the contact is
 * cleared, so no future-dated OWNER is ever created. An imported one is evidence and stays.
 */
async function correctSameDayOwner(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  timeline: VehicleParty[],
  owner: VehicleParty,
  customerId: string | null,
): Promise<void> {
  if (owner.source !== VehicleRecordSource.MANUAL) {
    throw new ConflictException({
      code: VEHICLE_PARTY_RULE_CODES.OWNER_IMPORTED_TODAY,
      message:
        'The owner was assigned today by an import; end it from tomorrow or correct it in the import',
    });
  }
  if (customerId === null) {
    await writeSameDayOwnerAudit(tx, ctx.tenantId, owner, null);
    await tx.vehicleParty.deleteMany({
      where: { id: owner.id, tenant_id: ctx.tenantId },
    });
    return;
  }
  const next = { ...toPartyInterval(owner), customer_id: customerId };
  if (findPartyConflict(timeline.map(toPartyInterval), next)) {
    throw overlapException(next);
  }
  await tx.vehicleParty.update({
    where: { tenant_id_id: { tenant_id: ctx.tenantId, id: owner.id } },
    data: { customer_id: customerId, notes: null },
  });
  await writeSameDayOwnerAudit(tx, ctx.tenantId, owner, customerId);
}

/** Ends the active OWNER on `effective` and starts the next one that day. */
async function handOverOwner(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  timeline: VehicleParty[],
  active: VehicleParty | null,
  customerId: string | null,
  source: VehicleRecordSource,
  effective: string,
): Promise<void> {
  const interval = active ? toPartyInterval(active) : null;
  if (active && interval && (interval.valid_from ?? '') >= ctx.today) {
    await correctSameDayOwner(tx, ctx, timeline, active, customerId);
    return;
  }
  if (active) {
    await tx.vehicleParty.update({
      where: { tenant_id_id: { tenant_id: ctx.tenantId, id: active.id } },
      data: { valid_to: dayToDate(effective) },
    });
  }
  if (customerId !== null) {
    await insertLockedParty(tx, ctx, vehicleId, {
      customer_id: customerId,
      role: VehiclePartyRole.OWNER,
      valid_from: effective,
      valid_to: null,
      notes: null,
      source,
    });
  }
}

/**
 * The day a hand-over takes effect: today unless the caller names a day. A named day is not in
 * the future and lies after the current owner started, so the ended interval is never empty.
 */
function resolveHandOverDay(
  ctx: PartyWriteContext,
  active: VehicleParty | null,
  requested: string | undefined,
): string {
  if (requested === undefined || requested === ctx.today) {
    return ctx.today;
  }
  const invalid = (code: string, message: string) =>
    new UnprocessableEntityException({ code, message });
  if (
    Number.isNaN(Date.parse(`${requested}T00:00:00Z`)) ||
    requested > ctx.today
  ) {
    throw invalid(
      VEHICLE_PARTY_RULE_CODES.FUTURE_START_UNSUPPORTED,
      'The hand-over day must be a valid day that is not in the future',
    );
  }
  const start = active ? dateToDay(active.valid_from) : null;
  if (start !== null && requested <= start) {
    throw invalid(
      VEHICLE_PARTY_RULE_CODES.INTERVAL_INVALID,
      'The hand-over day must be after the current owner started',
    );
  }
  return requested;
}

/**
 * What a new holder means for payer, leasing company and driver. `stay`: the same holder is saved again. `carry`: a
 * car that is not stock gets the first holder it ever had, so nobody is replaced and all go on for that holder.
 * `end`: a holder is replaced, also one removed earlier. Call it before the OWNER writes change the main contact.
 */
async function partiesFate(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  timeline: readonly VehicleParty[],
  active: VehicleParty | null,
  customerId: string,
): Promise<'stay' | 'carry' | 'end'> {
  if (active) return active.customer_id === customerId ? 'stay' : 'end';
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: ctx.tenantId },
    select: { customer_id: true, inventory_role: true, stock_status: true },
  });
  const holder = vehicle?.customer_id ?? null;
  if (holder !== null) return holder === customerId ? 'stay' : 'end';
  return replacesSomeone(ctx, vehicle, timeline) ? 'end' : 'carry';
}

/** A car without a holder still replaces one when it is stock, or had a holder who was removed since. */
function replacesSomeone(
  ctx: PartyWriteContext,
  vehicle: Parameters<typeof isDealerStock>[0],
  timeline: readonly VehicleParty[],
): boolean {
  return (
    ctx.leavingStock === true ||
    isDealerStock(vehicle) ||
    timeline.some(
      (row) =>
        row.role === VehiclePartyRole.OWNER ||
        row.role === VehiclePartyRole.PREVIOUS_OWNER,
    )
  );
}

/** The OWNER or PREVIOUS_OWNER row that ended last; the legacy contact starts where it ends. */
function latestOwnerSlotRow(intervals: PartyInterval[]): PartyInterval | null {
  const ended = intervals
    .filter(
      (row) =>
        (row.role === VehiclePartyRole.OWNER ||
          row.role === VehiclePartyRole.PREVIOUS_OWNER) &&
        row.valid_to !== null,
    )
    .sort((left, right) =>
      (left.valid_to ?? '').localeCompare(right.valid_to ?? ''),
    );
  return ended.at(-1) ?? null;
}

/**
 * Legacy vehicles have a main contact but no OWNER row. Before the next owner starts, that
 * contact is stored as an ended OWNER so the history keeps them.
 */
async function archiveLegacyContact(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  timeline: VehicleParty[],
  customerId: string | null,
): Promise<void> {
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: ctx.tenantId },
    select: { customer_id: true },
  });
  const previous = vehicle?.customer_id ?? null;
  if (previous === null || previous === customerId) {
    return;
  }
  const intervals = timeline.map(toPartyInterval);
  const lastEnded = latestOwnerSlotRow(intervals);
  // The contact is only left over from an owner that was ended explicitly: no second period.
  if (lastEnded?.customer_id === previous) {
    return;
  }
  const legacyStart = lastEnded?.valid_to ?? null;
  if (legacyStart !== null && legacyStart >= ctx.today) {
    return;
  }
  const legacy: NewParty = {
    customer_id: previous,
    role: VehiclePartyRole.OWNER,
    valid_from: legacyStart,
    valid_to: ctx.today,
    notes: null,
    source: VehicleRecordSource.LEGACY_IMPORT,
  };
  if (findPartyConflict(intervals, legacy)) {
    return;
  }
  await createPartyRow(tx, ctx.tenantId, vehicleId, legacy);
}

/**
 * The only writer of `Vehicle.customer_id`: the active OWNER and the main contact change
 * together, in the caller's transaction. The active OWNER ends and, for a customer, a new OWNER
 * starts (`source` is the origin of that row). The same customer changes nothing. `null` ends
 * the OWNER and starts none. When the holder changes or the car goes into stock, payer, leasing
 * company and driver end too (AUT-4697), except those in `keepPartyIds` (see `partiesFate`).
 */
export async function setOwnerInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  customerId: string | null,
  source: VehicleRecordSource,
  validFrom?: string,
  keepPartyIds?: readonly string[],
): Promise<void> {
  await lockVehicleForPartyWrite(tx, ctx.tenantId, vehicleId);
  if (customerId !== null) {
    await assertCustomerInTenant(tx, ctx.tenantId, customerId);
  }
  // Decided once, here: the hand-over below writes the contact more than once.
  const previousCustomerId = await loadMainContact(tx, ctx.tenantId, vehicleId);
  const timeline = await loadTimeline(tx, ctx.tenantId, vehicleId);
  const activeInterval = selectActiveOwner(
    timeline.map(toPartyInterval),
    ctx.today,
  );
  const active = timeline.find((row) => row.id === activeInterval?.id) ?? null;
  const unchanged = active
    ? active.customer_id === customerId
    : customerId === null;
  const effective = unchanged
    ? ctx.today
    : resolveHandOverDay(ctx, active, validFrom);
  const fate =
    customerId !== null &&
    timeline.some((row) => HAND_OVER_PARTY_ROLES.includes(row.role))
      ? await partiesFate(tx, ctx, vehicleId, timeline, active, customerId)
      : 'end';

  if (!unchanged) {
    if (!active) {
      await archiveLegacyContact(
        tx,
        { ...ctx, today: effective },
        vehicleId,
        timeline,
        customerId,
      );
    }
    await handOverOwner(
      tx,
      ctx,
      vehicleId,
      timeline,
      active,
      customerId,
      source,
      effective,
    );
  }
  if (fate !== 'stay') {
    await handOverPartiesInTx(tx, {
      tenantId: ctx.tenantId,
      timeline,
      effective,
      today: ctx.today,
      // Carried over like a kept party, so it does not show up as older than its owner.
      keepPartyIds:
        fate === 'carry' ? timeline.map((row) => row.id) : keepPartyIds,
    });
  }
  await tx.vehicle.updateMany({
    where: { id: vehicleId, tenant_id: ctx.tenantId },
    data: { customer_id: customerId },
  });
  await applyOwnerChange(tx, {
    tenantId: ctx.tenantId,
    vehicleId,
    previousCustomerId,
    nextCustomerId: customerId,
    keepKeys: ctx.keepCustomFieldKeys,
    cleared: ctx.clearedCustomFields,
  });
}

export type PartyBoundsUpdate = {
  valid_from: string | null;
  valid_to: string | null;
  notes: string | null;
};

/**
 * Changes the bounds and notes of one party. A null value keeps the stored one, so a blank
 * cell can never end a party or clear a note. The timeline is rechecked under the lock.
 */
export async function updatePartyBoundsInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  partyId: string,
  update: PartyBoundsUpdate,
): Promise<VehicleParty> {
  await lockVehicleForPartyWrite(tx, ctx.tenantId, vehicleId);
  const timeline = await loadTimeline(tx, ctx.tenantId, vehicleId);
  const party = timeline.find((row) => row.id === partyId);
  if (!party) {
    throw new NotFoundException(`Vehicle party ${partyId} not found`);
  }
  const next = {
    ...toPartyInterval(party),
    valid_from: update.valid_from ?? dateToDay(party.valid_from),
    valid_to: update.valid_to ?? dateToDay(party.valid_to),
  };
  const violation = validatePartyShape(next, ctx);
  if (violation) {
    throw violationToException(violation);
  }
  if (findPartyConflict(timeline.map(toPartyInterval), next)) {
    throw overlapException(next);
  }
  const previous =
    party.role === VehiclePartyRole.OWNER
      ? await loadMainContact(tx, ctx.tenantId, vehicleId)
      : null;
  const updated = await tx.vehicleParty.update({
    where: { tenant_id_id: { tenant_id: ctx.tenantId, id: party.id } },
    data: {
      valid_from: dayToDate(next.valid_from),
      valid_to: dayToDate(next.valid_to),
      notes: update.notes ?? party.notes,
    },
  });
  if (party.role === VehiclePartyRole.OWNER && isActiveOn(next, ctx.today)) {
    await tx.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: ctx.tenantId },
      data: { customer_id: party.customer_id },
    });
  }
  await applyOwnerRowChange(tx, ctx, updated, previous);
  return updated;
}
