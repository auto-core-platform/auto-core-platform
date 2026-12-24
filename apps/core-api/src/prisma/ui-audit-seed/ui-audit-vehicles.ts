import {
  VehicleInspectionType,
  VehicleNoticeType,
  VehiclePurchaseSellerType,
  VehicleRecordSource,
} from '@prisma/client';
import { VehicleInspectionRecordService } from '../../vehicle/vehicle-inspection-record.service.js';
import { VehicleService } from '../../vehicle/vehicle.service.js';
import { VehiclePurchaseService } from '../../vehicle-stock/vehicle-purchase.service.js';
import { VehicleSaleFinalizeService } from '../../vehicle-stock/vehicle-sale-finalize.service.js';
import { VehicleSaleService } from '../../vehicle-stock/vehicle-sale.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { viennaDate, viennaDay } from './ui-audit-dates.js';
import type {
  UiAuditMasterData,
  UiAuditVehicleKey,
} from './ui-audit-master-data.js';

/** §57a records: one overdue, one due this month, one due next month. */
const PICKERL: { vehicle: UiAuditVehicleKey; monthOffset: number }[] = [
  { vehicle: 'a4', monthOffset: -1 },
  { vehicle: 'golf', monthOffset: 0 },
  { vehicle: 'octavia', monthOffset: 1 },
];

/**
 * Dealer stock bought from the seed vendors. `sold` vehicles are sold to a customer with
 * the handover so far back that the shortened (1 year) Gewährleistung ends within 30 days.
 */
const STOCK = [
  {
    vin: 'WBA8E9G50JUA00201',
    make: 'BMW',
    model: '320d Touring',
    year: 2018,
    mileage: 98400,
    price: 18900,
    color: 'Mineralgrau',
  },
  {
    vin: 'WF0XXXGCDXKUA0202',
    make: 'Ford',
    model: 'Focus Traveller',
    year: 2019,
    mileage: 64200,
    price: 12900,
    color: 'Magnetic Grau',
  },
  {
    vin: 'ZFA31200000UA0203',
    make: 'Fiat',
    model: '500 Hybrid',
    year: 2021,
    mileage: 21800,
    price: 11400,
    color: 'Gelato Weiß',
  },
  {
    vin: 'VF3MCYHZRKUA00204',
    make: 'Peugeot',
    model: '3008 GT Line',
    year: 2019,
    mileage: 71300,
    price: 19900,
    color: 'Perla Nera',
    soldTo: 'steiner',
  },
] as const;

export async function seedUiAuditVehicles(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
): Promise<void> {
  await seedPickerlRecords(ctx, master);
  await seedOpenCampaigns(ctx, master);
  await seedDealerStock(ctx, master);
}

async function seedPickerlRecords(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
) {
  const records = service(ctx, VehicleInspectionRecordService);
  const [year, month] = viennaDate(0).split('-').map(Number);
  let created = 0;
  for (const entry of PICKERL) {
    const vehicleId = master.vehicles[entry.vehicle].id;
    // §57a due dates are only computed when the first registration is known.
    const vehicle = await ctx.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: ctx.tenantId },
      select: { year: true, first_registration_date: true },
    });
    if (vehicle && !vehicle.first_registration_date) {
      await service(ctx, VehicleService).update(vehicleId, {
        first_registration_date: `${vehicle.year ?? 2018}-04-10`,
      });
    }
    const existing = await ctx.prisma.vehicleInspectionRecord.count({
      where: { tenant_id: ctx.tenantId, vehicle_id: vehicleId },
    });
    if (existing > 0) continue;
    // The plakette is valid until month M; the last inspection was a year before.
    const validUntil = new Date(
      Date.UTC(year, month - 1 + entry.monthOffset, 1),
    );
    await records.create(vehicleId, {
      inspection_type: VehicleInspectionType.PICKERL_57A,
      inspected_on: viennaDate(-365 + entry.monthOffset * 30),
      plaketten_valid_until_year: validUntil.getUTCFullYear(),
      plaketten_valid_until_month: validUntil.getUTCMonth() + 1,
      station_name: 'Prüfstelle Autohaus Demo',
      notes: 'UIA-57A · Demo-Begutachtung',
    });
    created += 1;
  }
  ctx.log(`vehicles: ${created} §57a records created`);
}

/**
 * Campaigns and recalls arrive from manufacturer data (import or agent proposal), which a
 * local seed cannot replay, so the notices are written directly.
 */
async function seedOpenCampaigns(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
) {
  const notices = [
    {
      vehicle: 'golf',
      type: VehicleNoticeType.CAMPAIGN,
      ref: 'UIA-23Q7',
      title: 'Software-Update Motorsteuergerät',
      body: 'Herstellerkampagne 23Q7: Update der Motorsteuerung, ca. 0,5 h.',
    },
    {
      vehicle: 'passat',
      type: VehicleNoticeType.RECALL,
      ref: 'UIA-RC-48',
      title: 'Rückruf Airbag-Gasgenerator Beifahrerseite',
      body: 'Sicherheitsrückruf: Gasgenerator prüfen und ggf. tauschen.',
    },
    {
      vehicle: 'transporter',
      type: VehicleNoticeType.CAMPAIGN,
      ref: 'UIA-97A2',
      title: 'Nachrüstung Schiebetür-Sensor',
      body: 'Servicekampagne 97A2, Teile vorab bestellen.',
    },
  ] as const;
  let created = 0;
  for (const notice of notices) {
    const existing = await ctx.prisma.vehicleNotice.count({
      where: { tenant_id: ctx.tenantId, external_ref: notice.ref },
    });
    if (existing > 0) continue;
    await ctx.prisma.vehicleNotice.create({
      data: {
        tenant_id: ctx.tenantId,
        vehicle_id: master.vehicles[notice.vehicle].id,
        type: notice.type,
        title: notice.title,
        body: notice.body,
        external_ref: notice.ref,
        source: VehicleRecordSource.LEGACY_IMPORT,
        due_date: viennaDay(60),
      },
    });
    created += 1;
  }
  ctx.log(`vehicles: ${created} open campaigns/recalls created`);
}

async function seedDealerStock(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
) {
  const purchases = service(ctx, VehiclePurchaseService);
  const vendor = await ctx.prisma.vendor.findFirst({
    where: { tenant_id: ctx.tenantId },
    orderBy: { name: 'asc' },
    select: { id: true },
  });
  if (!vendor)
    throw new Error('No vendor from "prisma db seed" for vehicle purchases');
  let created = 0;
  for (const car of STOCK) {
    const existing = await ctx.prisma.vehicle.count({
      where: { tenant_id: ctx.tenantId, vin: car.vin },
    });
    if (existing > 0) continue;
    const purchase = await retry(() =>
      purchases.create({
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: vendor.id,
        vin: car.vin,
        make: car.make,
        model: car.model,
        year: car.year,
        mileage: car.mileage,
        color: car.color,
        purchase_price: Math.round(car.price * 0.82),
        tax_basis: 'DEALER_MARGIN',
      }),
    );
    const received = await retry(() => purchases.receive(purchase.id));
    const vehicleId = received.vehicle_id;
    if (!vehicleId) throw new Error(`Purchase of ${car.vin} has no vehicle`);
    await service(ctx, VehicleService).update(vehicleId, {
      first_registration_date: `${car.year}-03-15`,
    });
    if ('soldTo' in car) {
      await sellWithEndingGewaehrleistung(
        ctx,
        vehicleId,
        master.customers[car.soldTo],
        car.price,
      );
    }
    created += 1;
  }
  ctx.log(`vehicle stock: ${created} vehicles purchased`);
}

async function sellWithEndingGewaehrleistung(
  ctx: UiAuditSeedContext,
  vehicleId: string,
  customerId: string,
  price: number,
) {
  const handedOver = viennaDay(-345);
  const sale = await service(ctx, VehicleSaleService).create({
    vehicle_id: vehicleId,
    customer_id: customerId,
    sale_price: price,
    contract_concluded_at: handedOver,
    handed_over_at: handedOver,
    buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: true,
    gewaehrleistung_note:
      'Gewährleistung auf 1 Jahr verkürzt (Gebrauchtwagen, einzeln ausgehandelt)',
  });
  await service(ctx, VehicleSaleFinalizeService).finalize(sale.id);
}
