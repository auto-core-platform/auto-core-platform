import {
  Prisma,
  WorkshopBookingRequestReason,
  WorkshopBookingRequestStatus,
} from '@prisma/client';
import { APPOINTMENT_TYPE_SEEDS } from '../../online-booking/online-booking.constants.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';
import { viennaDate, viennaDateTime } from './ui-audit-dates.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';

/** Fixed public booking link of MAIN, so the audit URL does not change between resets. */
export const UI_AUDIT_BOOKING_SLUG = 'ui-audit-main';
const UI_AUDIT_BOOKING_PREFIX = 'UIA-BR-';
const HOUR_MS = 60 * 60_000;

export type UiAuditBookingSpec = {
  key: string;
  status: 'HELD' | 'REJECTED' | 'EXPIRED';
  customerName: string;
  email: string;
  plate: string;
  vehicleLabel?: string;
  appointmentTypeKey: (typeof APPOINTMENT_TYPE_SEEDS)[number]['key'];
  /** Index into the MAIN bays; HELD requests only. */
  bay?: number;
  /** Workdays from today (Mon-Fri) and Vienna start hour of the requested slot. */
  slot: { day: number; hour: number };
  /** HELD only: hours until the reservation lapses. */
  holdHours?: number;
  message: string;
};

/**
 * AUT-1897: requests in every state the booking list shows. The slots lie on day +2 and +3,
 * where the seed orders (day -6 to +1) hold no bay, and each HELD request owns its own bay and hour.
 */
export const UI_AUDIT_BOOKING_SPECS: UiAuditBookingSpec[] = [
  {
    key: '01',
    status: 'HELD',
    customerName: 'Gerhard Moser',
    email: 'uia-moser@demo.auto.core.at',
    plate: 'W-5520UA',
    appointmentTypeKey: 'service',
    bay: 0,
    slot: { day: 2, hour: 8 },
    holdHours: 24,
    message: 'Stammkunde, Kunde und Kennzeichen passen exakt.',
  },
  {
    key: '02',
    status: 'HELD',
    customerName: 'Elisabeth Wagner',
    email: 'e.wagner.privat@example.test',
    plate: 'W-7741UA',
    appointmentTypeKey: 'diagnosis',
    bay: 1,
    slot: { day: 2, hour: 8 },
    holdHours: 24,
    message: 'Stammkunde mit neuer E-Mail-Adresse.',
  },
  {
    key: '03',
    status: 'HELD',
    customerName: 'Andrea Steiner',
    email: 'uia-steiner@demo.auto.core.at',
    plate: 'W-4711XY',
    vehicleLabel: 'Fiat Panda',
    appointmentTypeKey: 'tyre_change',
    bay: 2,
    slot: { day: 2, hour: 11 },
    holdHours: 24,
    message: 'Fremdes Kennzeichen, nicht beim Kunden hinterlegt.',
  },
  {
    key: '04',
    status: 'HELD',
    customerName: 'Lukas Neumann',
    email: 'lukas.neumann@example.test',
    plate: 'W-9001NN',
    appointmentTypeKey: 'inspection_57a',
    bay: 0,
    slot: { day: 3, hour: 8 },
    holdHours: 24,
    message: 'Neukunde ohne Fahrzeugangabe.',
  },
  {
    key: '05',
    status: 'HELD',
    customerName: 'Johanna Huber',
    email: 'uia-huber@demo.auto.core.at',
    plate: 'W-123UA',
    appointmentTypeKey: 'service',
    bay: 1,
    slot: { day: 3, hour: 8 },
    holdHours: 24,
    message: 'Fahrzeug hat bereits einen offenen Auftrag.',
  },
  {
    key: '06',
    status: 'HELD',
    customerName: 'Markus Gruber',
    email: 'uia-gruber@demo.auto.core.at',
    plate: 'G-482UA',
    appointmentTypeKey: 'other',
    bay: 2,
    slot: { day: 3, hour: 11 },
    holdHours: 1,
    message: 'Reservierung läuft in 1 Stunde ab.',
  },
  {
    key: '07',
    status: 'REJECTED',
    customerName: 'Stefan Pichler',
    email: 'uia-pichler@demo.auto.core.at',
    plate: 'W-90UA',
    appointmentTypeKey: 'service',
    slot: { day: 2, hour: 14 },
    message: 'Abgelehnt: keine Kapazität.',
  },
  {
    key: '08',
    status: 'EXPIRED',
    customerName: 'Karin Leitner',
    email: 'uia-bau@demo.auto.core.at',
    plate: 'MD-818UA',
    appointmentTypeKey: 'tyre_change',
    slot: { day: 2, hour: 14 },
    message: 'Abgelaufen: Reservierung nicht bestätigt.',
  },
];

/** Plate as the public form stores it: uppercase, no spaces or hyphens. */
export function normalizeSeedPlate(plate: string): string {
  return plate.replace(/[\s-]/g, '').toUpperCase();
}

/** The specs that are not in the database yet (matched by their `UIA-BR-` marker). */
export function missingBookingSpecs(
  existingMarkers: ReadonlySet<string>,
): UiAuditBookingSpec[] {
  return UI_AUDIT_BOOKING_SPECS.filter(
    (spec) => !existingMarkers.has(`${UI_AUDIT_BOOKING_PREFIX}${spec.key}`),
  );
}

type SeedAppointmentType = { id: string; default_duration_minutes: number };

/** The `reason` a closed request carries; `null` for a request that is still held. */
export function bookingReason(
  status: UiAuditBookingSpec['status'],
): WorkshopBookingRequestReason | null {
  if (status === 'REJECTED') return WorkshopBookingRequestReason.NO_CAPACITY;
  if (status === 'EXPIRED') return WorkshopBookingRequestReason.EXPIRED;
  return null;
}

/** The Vienna calendar day offset of the `n`-th workday (Mon-Fri) after today, so no slot falls on a weekend. */
export function workdayOffset(n: number, now: Date): number {
  let offset = 0;
  let left = n;
  while (left > 0) {
    offset += 1;
    const weekday = new Date(
      `${viennaDate(offset, now)}T12:00:00Z`,
    ).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return offset;
}

/** The row for one request; every time is relative to `now` (pure, so it is unit-tested). */
export function buildBookingRow(
  spec: UiAuditBookingSpec,
  type: SeedAppointmentType,
  place: { tenantId: string; siteId: string; bayId: string | null },
  now: Date,
): Prisma.WorkshopBookingRequestUncheckedCreateInput {
  const held = spec.status === 'HELD';
  const start = viennaDateTime(
    workdayOffset(spec.slot.day, now),
    spec.slot.hour,
    0,
    now,
  );
  return {
    tenant_id: place.tenantId,
    site_id: place.siteId,
    status: WorkshopBookingRequestStatus[spec.status],
    appointment_type_id: type.id,
    customer_name: spec.customerName,
    email: spec.email,
    email_normalized: spec.email.toLowerCase(),
    plate: spec.plate,
    plate_normalized: normalizeSeedPlate(spec.plate),
    vehicle_label: spec.vehicleLabel ?? null,
    message: `${UI_AUDIT_BOOKING_PREFIX}${spec.key} · ${spec.message}`,
    locale: 'de',
    verified_at: new Date(now.getTime() - HOUR_MS),
    bay_id: held ? place.bayId : null,
    scheduled_start_at: start,
    scheduled_end_at: new Date(
      start.getTime() + type.default_duration_minutes * 60_000,
    ),
    hold_expires_at: held
      ? new Date(now.getTime() + (spec.holdHours ?? 24) * HOUR_MS)
      : null,
    pending_expires_at: new Date(now.getTime() + 14 * 60_000),
    reason: bookingReason(spec.status),
    decided_at: held ? null : new Date(now.getTime() - 24 * HOUR_MS),
  };
}

async function enableOnlineBooking(ctx: UiAuditSeedContext): Promise<void> {
  const tenantId = ctx.tenantId;
  await ctx.prisma.tenant.update({
    where: { id: tenantId },
    data: { online_booking_enabled: true },
  });
  const typeCount = await ctx.prisma.workshopAppointmentType.count({
    where: { tenant_id: tenantId },
  });
  if (typeCount === 0) {
    await ctx.prisma.workshopAppointmentType.createMany({
      data: APPOINTMENT_TYPE_SEEDS.map((seed, index) => ({
        tenant_id: tenantId,
        name: seed.de,
        default_duration_minutes: seed.minutes,
        is_online_bookable: true,
        sort_order: index,
        seed_key: seed.key,
      })),
    });
  }
  await ctx.prisma.workshopOnlineBookingSettings.upsert({
    where: {
      tenant_id_site_id: { tenant_id: tenantId, site_id: ctx.sites.main },
    },
    update: { public_slug: UI_AUDIT_BOOKING_SLUG },
    create: {
      tenant_id: tenantId,
      site_id: ctx.sites.main,
      public_slug: UI_AUDIT_BOOKING_SLUG,
    },
  });
}

async function seededMarkers(ctx: UiAuditSeedContext): Promise<Set<string>> {
  const rows = await ctx.prisma.workshopBookingRequest.findMany({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      message: { startsWith: UI_AUDIT_BOOKING_PREFIX },
    },
    select: { message: true },
  });
  return new Set(rows.map((row) => (row.message ?? '').slice(0, 9)));
}

/**
 * AUT-1897: switches online booking on for MAIN (flag, appointment types, fixed slug) and adds
 * verified requests, so the "Buchungsanfragen" module can be tested without a delivered OTP code.
 * Idempotent: requests are matched by the `UIA-BR-nn` marker at the start of the message.
 */
export async function seedUiAuditBooking(
  ctx: UiAuditSeedContext,
  master: Pick<UiAuditMasterData, 'bays'>,
): Promise<void> {
  await enableOnlineBooking(ctx);
  const types = await ctx.prisma.workshopAppointmentType.findMany({
    where: { tenant_id: ctx.tenantId, seed_key: { not: null } },
    select: { id: true, seed_key: true, default_duration_minutes: true },
  });
  const now = new Date();
  const todo = missingBookingSpecs(await seededMarkers(ctx));
  let created = 0;
  for (const spec of todo) {
    const type = types.find((row) => row.seed_key === spec.appointmentTypeKey);
    if (!type) {
      ctx.log(
        `booking: no appointment type "${spec.appointmentTypeKey}", request ${spec.key} skipped`,
      );
      continue;
    }
    const place = {
      tenantId: ctx.tenantId,
      siteId: ctx.sites.main,
      bayId: master.bays.main[spec.bay ?? 0] ?? null,
    };
    await ctx.prisma.workshopBookingRequest.create({
      data: buildBookingRow(spec, type, place, now),
    });
    created += 1;
  }
  ctx.log(
    `booking: online booking on, slug ${UI_AUDIT_BOOKING_SLUG}, ${created} requests created, ${UI_AUDIT_BOOKING_SPECS.length - todo.length} already present`,
  );
}
