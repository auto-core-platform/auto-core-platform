import { ConflictException } from '@nestjs/common';
import { LoanerBookingStatus, Prisma } from '@prisma/client';
import {
  CUSTOMER_ERASE_LOANER_OUT,
  CUSTOMER_ERASE_OPEN_RESERVATIONS,
} from './loaner.constants.js';
import { buildOpenLoanerFeeWhere } from './loaner-fee.helpers.js';
import { formatLoanerPeriodBound } from './loaner.errors.js';
import {
  LOANER_RETENTION_SELECT,
  loanerDriverRetentionEnd,
} from './loaner-driver-retention.js';

/** Replaces the required damage note; zone and photo stay as vehicle condition. */
export const ERASED_DAMAGE_NOTE = 'Text entfernt (DSGVO)';

const CLOSED_STATUSES = [
  LoanerBookingStatus.RETURNED,
  LoanerBookingStatus.CANCELLED,
  LoanerBookingStatus.NO_SHOW,
];

export interface LoanerErasureDriver {
  company_name: string | null;
  first_name: string;
  last_name: string;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
}

export interface LoanerErasureInput {
  tenantId: string;
  customerId: string;
  /** Customer data as it was before the anonymisation. */
  driver: LoanerErasureDriver;
  confirmOpenReservations: boolean;
  now: Date;
}

function findOpenBookings(
  tx: Pick<Prisma.TransactionClient, 'loanerBooking'>,
  tenantId: string,
  customerId: string,
) {
  return tx.loanerBooking.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: {
        in: [LoanerBookingStatus.HANDED_OVER, LoanerBookingStatus.RESERVED],
      },
    },
    select: {
      id: true,
      status: true,
      planned_from: true,
      loaner_vehicle: {
        select: { display_name: true, vehicle: { select: { plate: true } } },
      },
    },
    orderBy: { planned_from: 'asc' },
  });
}

type OpenBooking = Awaited<ReturnType<typeof findOpenBookings>>[number];

const bookingLabel = (b: Pick<OpenBooking, 'loaner_vehicle'>) =>
  b.loaner_vehicle.vehicle.plate ?? b.loaner_vehicle.display_name;

/** Loaners the customer still has; they always refuse the erasure (AUT-3987). */
export async function findLoanersOut(
  client: Pick<Prisma.TransactionClient, 'loanerBooking'>,
  tenantId: string,
  customerId: string,
): Promise<{ id: string; label: string }[]> {
  const bookings = await findOpenBookings(client, tenantId, customerId);
  return bookings
    .filter((b) => b.status === LoanerBookingStatus.HANDED_OVER)
    .map((b) => ({ id: b.id, label: bookingLabel(b) }));
}

/**
 * Returned loans whose cost is still "Noch zu verrechnen" (AUT-3985), at every site of the tenant. `countedOrder`
 * names the sales orders that block on their own: a cost on one of them is not listed a second time.
 */
export async function findOpenLoanerFees(
  client: Pick<Prisma.TransactionClient, 'loanerBooking'>,
  tenantId: string,
  customerId: string,
  countedOrder: Prisma.SalesOrderWhereInput,
) {
  // site-scope-exempt: erasure blockers are tenant-wide (AUT-2819)
  const bookings = await client.loanerBooking.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      AND: [
        buildOpenLoanerFeeWhere(tenantId, null),
        {
          OR: [
            { fee_sales_order_id: null },
            { fee_sales_order: { isNot: countedOrder } },
          ],
        },
      ],
    },
    select: {
      id: true,
      loaner_vehicle: {
        select: {
          display_name: true,
          site_id: true,
          site: { select: { name: true } },
          vehicle: { select: { plate: true } },
        },
      },
    },
    orderBy: { returned_at: 'asc' },
  });
  return bookings.map((booking) => ({
    id: booking.id,
    number: bookingLabel(booking),
    href: '/workshop/loaner-vehicles',
    siteId: booking.loaner_vehicle.site_id,
    siteName: booking.loaner_vehicle.site.name,
  }));
}

/** Refuses while a loaner is out; open reservations do not refuse here, they need a confirmation. */
export async function assertNoLoanerOut(
  client: Pick<Prisma.TransactionClient, 'loanerBooking'>,
  tenantId: string,
  customerId: string,
): Promise<void> {
  assertNoBlockingBooking(
    await findOpenBookings(client, tenantId, customerId),
    true,
  );
}

/** A loaner still with the customer always refuses; reservations refuse until the caller confirms them. */
function assertNoBlockingBooking(
  bookings: OpenBooking[],
  confirmOpenReservations: boolean,
): void {
  const out = bookings.filter(
    (b) => b.status === LoanerBookingStatus.HANDED_OVER,
  );
  const reservations = bookings
    .filter((b) => b.status === LoanerBookingStatus.RESERVED)
    .map(
      (b) => `${bookingLabel(b)} (${formatLoanerPeriodBound(b.planned_from)})`,
    )
    .join(', ');
  if (out.length > 0) {
    throw new ConflictException({
      code: CUSTOMER_ERASE_LOANER_OUT,
      message: 'A loaner vehicle is still with the customer.',
      plates: out.map(bookingLabel).join(', '),
      ...(reservations && { reservations }),
    });
  }
  if (reservations && !confirmOpenReservations) {
    throw new ConflictException({
      code: CUSTOMER_ERASE_OPEN_RESERVATIONS,
      message:
        'The customer has open loaner reservations. Confirm to cancel them.',
      reservations,
    });
  }
}

/** Name, address, period and plate of returned loans still inside the retention period. */
async function keepDriverRecords(
  tx: Prisma.TransactionClient,
  input: LoanerErasureInput,
): Promise<void> {
  const returned = await tx.loanerBooking.findMany({
    where: {
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      status: LoanerBookingStatus.RETURNED,
      returned_at: { not: null },
    },
    select: {
      id: true,
      planned_from: true,
      handed_over_at: true,
      returned_at: true,
      loaner_vehicle: {
        select: {
          vehicle: { select: { plate: true } },
          ...LOANER_RETENTION_SELECT,
        },
      },
    },
  });
  const records = returned.flatMap((booking) => {
    const returnedAt = booking.returned_at;
    const entity = booking.loaner_vehicle.site.legal_entity;
    if (
      !returnedAt ||
      loanerDriverRetentionEnd(returnedAt, entity) <= input.now
    ) {
      return [];
    }
    return [
      {
        ...input.driver,
        tenant_id: input.tenantId,
        loaner_booking_id: booking.id,
        plate: booking.loaner_vehicle.vehicle.plate,
        handed_over_at: booking.handed_over_at ?? booking.planned_from,
        returned_at: returnedAt,
      },
    ];
  });
  if (records.length > 0) {
    // A record filled again is erased again (AUT-4698): the first driver record of a loan stays.
    await tx.loanerDriverRecord.createMany({
      data: records,
      skipDuplicates: true,
    });
  }
}

/** Free text of closed loans can name the customer, their licence or phone number. */
async function clearClosedLoanTexts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  const closed = {
    tenant_id: tenantId,
    customer_id: customerId,
    status: { in: CLOSED_STATUSES },
  };
  await tx.loanerBooking.updateMany({
    where: closed,
    data: {
      notes: null,
      damage_notes_out: null,
      damage_notes_in: null,
      fee_waived_reason: null,
      terms_snapshot: Prisma.DbNull,
      daily_rate_reason: null,
      contact_note: null,
    },
  });
  await tx.loanerProtocolSignature.deleteMany({
    where: { tenant_id: tenantId, booking: closed },
  });
  await tx.loanerVehicleDamage.updateMany({
    where: { tenant_id: tenantId, booking: closed },
    data: { note: ERASED_DAMAGE_NOTE },
  });
  // A fine notice names the driver.
  await tx.loanerCharge.updateMany({
    where: { tenant_id: tenantId, booking: closed },
    data: {
      attachment_data_url: null,
      attachment_name: null,
      waived_reason: null,
    },
  });
}

/** Loaner part of the GDPR erasure (AUT-3987); runs inside the erasure transaction. */
export async function eraseCustomerLoanerData(
  tx: Prisma.TransactionClient,
  input: LoanerErasureInput,
): Promise<void> {
  const { tenantId, customerId, confirmOpenReservations } = input;
  assertNoBlockingBooking(
    await findOpenBookings(tx, tenantId, customerId),
    confirmOpenReservations,
  );
  await tx.loanerBooking.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: LoanerBookingStatus.RESERVED,
    },
    data: { status: LoanerBookingStatus.CANCELLED },
  });
  // A hand-over that committed meanwhile is visible now; the update above locked the rest.
  assertNoBlockingBooking(
    await findOpenBookings(tx, tenantId, customerId),
    false,
  );
  await keepDriverRecords(tx, input);
  await clearClosedLoanTexts(tx, tenantId, customerId);
}
