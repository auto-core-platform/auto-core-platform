import { TyreRimType, TyreSeason } from '@prisma/client';
import { LoanerVehiclesService } from '../../loaner-vehicles/loaner-vehicles.service.js';
import { TyreStorageService } from '../../tyre-storage/tyre-storage.service.js';
import { VehicleService } from '../../vehicle/vehicle.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { viennaDate, viennaDateTime } from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

const LOANERS = [
  {
    vin: 'WVWZZZAWZPUA00101',
    make: 'Volkswagen',
    model: 'Polo',
    plate: 'W-ERS1UA',
    name: 'VW Polo (Ersatzwagen 1)',
  },
  {
    vin: 'TMBJR7NW0PUA00102',
    make: 'Skoda',
    model: 'Scala',
    plate: 'W-ERS2UA',
    name: 'Skoda Scala (Ersatzwagen 2)',
  },
  {
    vin: 'VF1RJB00X7UA00103',
    make: 'Renault',
    model: 'Captur',
    plate: 'W-ERS3UA',
    name: 'Renault Captur (Ersatzwagen 3)',
  },
] as const;

/** Loaner fleet with a reserved, an active (handed over) and an overdue booking. */
export async function seedUiAuditLoaners(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  orderIds: Record<string, string>,
): Promise<void> {
  const loaners = service(ctx, LoanerVehiclesService);
  const fleetIds: string[] = [];
  for (const loaner of LOANERS) {
    fleetIds.push(await ensureLoaner(ctx, loaners, loaner));
  }
  const bookings = await ctx.prisma.loanerBooking.count({
    where: { tenant_id: ctx.tenantId, loaner_vehicle_id: { in: fleetIds } },
  });
  if (bookings > 0) {
    ctx.log('loaners: bookings already present, skipped');
    return;
  }
  const overdue = await loaners.createBooking({
    loanerVehicleId: fleetIds[0],
    customerId: master.vehicles.passat.customerId,
    workshopOrderId: orderIds['UIA-WO-06'],
    plannedFrom: viennaDateTime(-3, 8).toISOString(),
    plannedTo: viennaDateTime(-1, 17).toISOString(),
    notes:
      'UIA-LB-01 · Rückgabe überfällig, Kunde telefonisch nicht erreichbar',
  });
  await loaners.handOverBooking(overdue.id, {
    odometerOut: 18450,
    fuelOut: 100,
    driverLicenceChecked: true,
  });
  const active = await loaners.createBooking({
    loanerVehicleId: fleetIds[1],
    customerId: master.vehicles.clio.customerId,
    workshopOrderId: orderIds['UIA-WO-04'],
    plannedFrom: viennaDateTime(0, 7, 30).toISOString(),
    plannedTo: viennaDateTime(1, 17).toISOString(),
    notes: 'UIA-LB-02 · Ersatzwagen während Ölservice und Klimaservice',
  });
  await loaners.handOverBooking(active.id, {
    odometerOut: 9320,
    fuelOut: 75,
    driverLicenceChecked: true,
    damageNotesOut: 'Kratzer Stoßstange hinten links (bekannt)',
  });
  await loaners.createBooking({
    loanerVehicleId: fleetIds[2],
    customerId: master.vehicles.golf.customerId,
    workshopOrderId: orderIds['UIA-WO-01'],
    plannedFrom: viennaDateTime(1, 7, 30).toISOString(),
    plannedTo: viennaDateTime(1, 18).toISOString(),
    notes: 'UIA-LB-03 · Reserviert für §57a-Termin morgen',
  });
  ctx.log('loaners: 3 fleet vehicles, 3 bookings (reserved, active, overdue)');
}

async function ensureLoaner(
  ctx: UiAuditSeedContext,
  loaners: LoanerVehiclesService,
  loaner: (typeof LOANERS)[number],
): Promise<string> {
  let vehicle = await ctx.prisma.vehicle.findFirst({
    where: { tenant_id: ctx.tenantId, vin: loaner.vin },
    select: { id: true },
  });
  vehicle ??= await service(ctx, VehicleService).create({
    make: loaner.make,
    model: loaner.model,
    year: 2023,
    vin: loaner.vin,
    plate: loaner.plate,
  });
  if (!vehicle) throw new Error(`Loaner vehicle ${loaner.vin} was not created`);
  const fleet = await ctx.prisma.loanerVehicle.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      vehicle_id: vehicle.id,
    },
    select: { id: true },
  });
  if (fleet) return fleet.id;
  const created = await loaners.createFleetVehicle({
    vehicleId: vehicle.id,
    displayName: loaner.name,
    dailyRateCents: 3900,
  });
  return created.id;
}

const TYRE_SETS = [
  {
    key: 'UIA-RS-01',
    vehicle: 'golf',
    label: 'Sommerkompletträder Golf',
    season: TyreSeason.SUMMER,
    rimType: TyreRimType.ALLOY,
    brand: 'Continental',
    model: 'PremiumContact 7',
    dimension: '225/45 R17 94W',
    tread: 5.5,
    swapInDays: 120,
  },
  {
    key: 'UIA-RS-02',
    vehicle: 'octavia',
    label: 'Sommerreifen Octavia',
    season: TyreSeason.SUMMER,
    rimType: TyreRimType.STEEL,
    brand: 'Michelin',
    model: 'Primacy 4+',
    dimension: '205/55 R16 91V',
    tread: 3.2,
    swapInDays: -2,
  },
  {
    key: 'UIA-RS-03',
    vehicle: 'transporter',
    label: 'Sommerreifen Transporter',
    season: TyreSeason.SUMMER,
    rimType: TyreRimType.STEEL,
    brand: 'Semperit',
    model: 'Van-Life 3',
    dimension: '215/65 R16C 109/107T',
    tread: 6.1,
    swapInDays: 130,
  },
] as const;

/** Tyre sets in the tyre hotel, one of them due for the seasonal swap. */
export async function seedUiAuditTyreSets(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
): Promise<void> {
  const tyres = service(ctx, TyreStorageService);
  const hotel = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      code: 'WH-TIRE-01',
    },
    select: { id: true },
  });
  let created = 0;
  for (const [index, set] of TYRE_SETS.entries()) {
    const existing = await ctx.prisma.tyreSet.findFirst({
      where: { tenant_id: ctx.tenantId, idempotency_key: set.key },
      select: { id: true },
    });
    if (existing) continue;
    const vehicle = master.vehicles[set.vehicle];
    await retry(() =>
      tyres.createIdempotent(
        {
          customerId: vehicle.customerId,
          vehicleId: vehicle.id,
          locationId: hotel?.id,
          label: set.label,
          season: set.season,
          tyreCount: 4,
          rimType: set.rimType,
          brand: set.brand,
          model: set.model,
          dimension: set.dimension,
          dotCodes: ['2423'],
          treadDepthMm: {
            FL: set.tread,
            FR: set.tread,
            RL: set.tread + 0.3,
            RR: set.tread + 0.3,
          },
          conditionNotes:
            set.tread < 4
              ? 'Profil knapp, Erneuerung empfehlen'
              : 'Guter Zustand',
          binLabel: `R-${String(index + 1).padStart(2, '0')}`,
          plannedSwapOn: viennaDate(set.swapInDays),
        },
        set.key,
      ),
    );
    created += 1;
  }
  ctx.log(`tyre storage: ${created} tyre sets created`);
}
