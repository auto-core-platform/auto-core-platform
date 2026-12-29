import {
  LocationType,
  TyreRimType,
  TyreSeason,
  TyreWheelPosition,
  TyreWinterMarking,
} from '@prisma/client';
import { LocationService } from '../../inventory/location.service.js';
import { setLoanerNowForTests } from '../../loaner-vehicles/loaner-clock.js';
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
  // The overdue demo booking starts in the past; new bookings may not end in the past, so book it at its own start.
  setLoanerNowForTests(viennaDateTime(-3, 8));
  const overdue = await loaners.createBooking({
    loanerVehicleId: fleetIds[0],
    customerId: master.vehicles.passat.customerId,
    plannedFrom: viennaDateTime(-3, 8).toISOString(),
    plannedTo: viennaDateTime(-1, 17).toISOString(),
    notes:
      'UIA-LB-01 · Rückgabe überfällig, Kunde telefonisch nicht erreichbar',
  });
  await loaners.handOverBooking(overdue.id, {
    odometerOut: 18450,
    fuelOut: 100,
    driverLicenceChecked: true,
    drivers: [{ isCustomer: true, licenceClass: 'B', licenceNoExpiry: true }],
  });
  // An early hand-over needs a confirmation: run the clock to the booking start so the seed is time-of-day independent.
  setLoanerNowForTests(viennaDateTime(0, 7, 30));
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
    drivers: [{ isCustomer: true, licenceClass: 'B', licenceNoExpiry: true }],
    damageNotesOut: 'Kratzer Stoßstange hinten links (bekannt)',
  });
  setLoanerNowForTests(undefined);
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

/** Customer shelves of the tyre hotel (type `customer_storage`, the type the check-in dialog offers). */
const TYRE_SHELVES = [
  { code: 'RL-A', name: 'Reifenregal A' },
  { code: 'RL-B', name: 'Reifenregal B' },
] as const;

type TyreSetSpec = {
  key: string;
  vehicle: 'golf' | 'octavia' | 'transporter' | 'yaris';
  label: string;
  season: TyreSeason;
  rimType: TyreRimType;
  brand: string;
  model: string;
  dimension: string;
  /** Tread depth in mm; the rear axle is 0.3 mm deeper. */
  tread: number;
  dot: string;
  shelf: (typeof TYRE_SHELVES)[number]['code'];
  swapInDays: number;
  /** The set is on the customer's car (check-out booked after the check-in). */
  onVehicle?: boolean;
};

export const TYRE_SETS: readonly TyreSetSpec[] = [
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
    dot: '2423',
    shelf: 'RL-A',
    swapInDays: 120,
  },
  {
    // Winter set below 4 mm with a DOT older than 6 years: tread and age warnings.
    key: 'UIA-RS-02',
    vehicle: 'octavia',
    label: 'Winterreifen Octavia',
    season: TyreSeason.WINTER,
    rimType: TyreRimType.STEEL,
    brand: 'Michelin',
    model: 'Alpin 6',
    dimension: '205/55 R16 91H',
    tread: 3.6,
    dot: '1517',
    shelf: 'RL-A',
    swapInDays: -2,
  },
  {
    // Summer set under the 3 mm recommendation: traffic light "Erneuerung empfohlen".
    key: 'UIA-RS-03',
    vehicle: 'transporter',
    label: 'Sommerreifen Transporter',
    season: TyreSeason.SUMMER,
    rimType: TyreRimType.STEEL,
    brand: 'Semperit',
    model: 'Van-Life 3',
    dimension: '215/65 R16C 109/107T',
    tread: 2.7,
    dot: '2423',
    shelf: 'RL-B',
    swapInDays: 130,
  },
  {
    key: 'UIA-RS-04',
    vehicle: 'yaris',
    label: 'Winterkompletträder Yaris (am Fahrzeug)',
    season: TyreSeason.WINTER,
    rimType: TyreRimType.ALLOY,
    brand: 'Pirelli',
    model: 'Cinturato Winter 2',
    dimension: '185/65 R15 88T',
    tread: 6.2,
    dot: '3524',
    shelf: 'RL-B',
    swapInDays: 14,
    onVehicle: true,
  },
];

/** Wheels of a set: front axle `tread`, rear axle 0.3 mm deeper (rounded to 1/100 mm). */
export function tyreSetWheels(set: TyreSetSpec) {
  const positions: [TyreWheelPosition, number][] = [
    [TyreWheelPosition.FL, set.tread],
    [TyreWheelPosition.FR, set.tread],
    [TyreWheelPosition.RL, set.tread + 0.3],
    [TyreWheelPosition.RR, set.tread + 0.3],
  ];
  return positions.map(([position, tread]) => ({
    position,
    treadMiddleMm: Math.round(tread * 100) / 100,
    season: set.season,
    winterMarking:
      set.season === TyreSeason.WINTER
        ? TyreWinterMarking.ALPINE
        : TyreWinterMarking.NONE,
    brand: set.brand,
    model: set.model,
    size: set.dimension,
    dot: set.dot,
  }));
}

/** Tyre hotel: two customer shelves, measured sets on them, one set on the car, tyre features on. */
export async function seedUiAuditTyreSets(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
): Promise<void> {
  const tyres = service(ctx, TyreStorageService);
  const shelves = await ensureTyreShelves(ctx);
  await ctx.prisma.tyreStorageSettings.upsert({
    where: { tenant_id: ctx.tenantId },
    create: {
      tenant_id: ctx.tenantId,
      tyre_qr_scan_enabled: true,
      tyre_prepare_list_enabled: true,
      tyre_storage_receipt_enabled: true,
    },
    update: {
      tyre_qr_scan_enabled: true,
      tyre_prepare_list_enabled: true,
      tyre_storage_receipt_enabled: true,
    },
  });
  let created = 0;
  for (const set of TYRE_SETS) {
    const existing = await ctx.prisma.tyreSet.findFirst({
      where: { tenant_id: ctx.tenantId, idempotency_key: set.key },
      select: { id: true, status: true },
    });
    let id = existing?.id;
    if (!existing) {
      const vehicle = master.vehicles[set.vehicle];
      const response = await retry(() =>
        tyres.createIdempotent(
          {
            customerId: vehicle.customerId,
            vehicleId: vehicle.id,
            locationId: shelves[set.shelf],
            label: set.label,
            season: set.season,
            tyreCount: 4,
            rimType: set.rimType,
            brand: set.brand,
            model: set.model,
            dimension: set.dimension,
            dotCodes: [set.dot],
            wheels: tyreSetWheels(set),
            binLabel: `${set.shelf}-${set.key.slice(-2)}`,
            // The API rejects past swap dates; overdue sets are backdated below.
            plannedSwapOn: viennaDate(Math.max(0, set.swapInDays)),
          },
          set.key,
        ),
      );
      id = response.response.id;
      if (set.swapInDays < 0) {
        await ctx.prisma.tyreSet.update({
          where: { id },
          data: { planned_swap_on: new Date(viennaDate(set.swapInDays)) },
        });
      }
      created += 1;
    }
    if (
      set.onVehicle &&
      id &&
      (!existing || existing.status === 'IN_STORAGE')
    ) {
      await retry(() => tyres.checkOut(id, {}));
    }
  }
  ctx.log(
    `tyre storage: ${TYRE_SHELVES.length} shelves, ${created} tyre sets created`,
  );
}

async function ensureTyreShelves(
  ctx: UiAuditSeedContext,
): Promise<Record<(typeof TYRE_SHELVES)[number]['code'], string>> {
  const hotel = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      code: 'WH-TIRE-01',
    },
    select: { id: true },
  });
  if (!hotel)
    throw new Error('Warehouse WH-TIRE-01 from "prisma db seed" is missing');
  const ids = {} as Record<(typeof TYRE_SHELVES)[number]['code'], string>;
  for (const shelf of TYRE_SHELVES) {
    const existing = await ctx.prisma.storageLocation.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        code: shelf.code,
      },
      select: { id: true },
    });
    ids[shelf.code] =
      existing?.id ??
      (
        await service(ctx, LocationService).create({
          name: shelf.name,
          code: shelf.code,
          type: LocationType.customer_storage,
          parentId: hotel.id,
        })
      ).id;
  }
  return ids;
}
