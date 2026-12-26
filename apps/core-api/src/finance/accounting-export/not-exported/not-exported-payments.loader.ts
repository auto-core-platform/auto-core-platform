import { calendarDateInTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import {
  buildExportDocumentDateFilter,
  buildExportInstantFilter,
} from '../accounting-export-period.js';
import { accountingExportDocumentHref } from '../accounting-export-readiness.js';
import { resolvePurchaseInvoiceOwner } from '../accounting-export-purchase-invoices.js';
import { REVERSAL_SUFFIX } from '../accounting-export-write-off-ids.js';
import type { NotExportedItem } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type Booking = { date: string; id: string; reversed: boolean };

/** The payment on its day, and a counter entry on the day it was cancelled. */
function bookingsInPeriod(
  payment: { id: string; paid_at: Date; cancelled_at: Date | null },
  from: string,
  to: string,
): Booking[] {
  const bookings: Booking[] = [
    { id: payment.id, date: isoDay(payment.paid_at), reversed: false },
  ];
  if (payment.cancelled_at) {
    bookings.push({
      id: `${payment.id}${REVERSAL_SUFFIX}`,
      date: calendarDateInTimeZone(payment.cancelled_at),
      reversed: true,
    });
  }
  return bookings.filter((entry) => entry.date >= from && entry.date <= to);
}

function paidOrCancelledIn(dateFrom: Date, dateTo: Date) {
  return [
    { paid_at: buildExportDocumentDateFilter(dateFrom, dateTo) },
    { cancelled_at: buildExportInstantFilter(dateFrom, dateTo) },
  ];
}

async function loadBillPaymentItems({
  prisma,
  tenantId,
  legalEntityId,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const [payments, entities] = await Promise.all([
    prisma.purchaseInvoicePayment.findMany({
      where: { tenant_id: tenantId, OR: paidOrCancelledIn(dateFrom, dateTo) },
      select: {
        id: true,
        paid_at: true,
        cancelled_at: true,
        amount: true,
        discount_amount: true,
        vendor_credit_note: { select: { credit_number: true } },
        purchase_invoice: {
          select: {
            id: true,
            vendor_invoice_number: true,
            legal_entity_id: true,
            vendor: { select: { name: true } },
            lines: {
              select: {
                purchase_order_item: {
                  select: {
                    purchase_order: {
                      select: {
                        site_id: true,
                        site: { select: { legal_entity_id: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ paid_at: 'asc' }, { id: 'asc' }],
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    }),
  ]);
  const entityIds = entities.map((entity) => entity.id);
  return payments.flatMap((payment) => {
    const bill = payment.purchase_invoice;
    const owner = resolvePurchaseInvoiceOwner(bill, entityIds);
    // Same rule as the export: a bill without an owner shows for every company.
    if (owner.legalEntityId && owner.legalEntityId !== legalEntityId) return [];
    const creditNumber = payment.vendor_credit_note?.credit_number;
    return bookingsInPeriod(payment, isoDay(dateFrom), isoDay(dateTo)).map(
      (booking): NotExportedItem => ({
        id: booking.id,
        kind: 'SUPPLIER_PAYMENT',
        date: booking.date,
        siteId: owner.siteId,
        reference: [bill.vendor_invoice_number, creditNumber]
          .filter(Boolean)
          .join(' / '),
        party: bill.vendor.name,
        quantity: null,
        amount: (booking.reversed
          ? payment.amount.neg()
          : payment.amount
        ).toFixed(2),
        discount: (booking.reversed
          ? payment.discount_amount.neg()
          : payment.discount_amount
        ).toFixed(2),
        href: accountingExportDocumentHref('PURCHASE_INVOICE', bill.id),
      }),
    );
  });
}

/** Money paid to car sellers. Offsets are in the booking file already. */
async function loadVehiclePaymentItems({
  prisma,
  tenantId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const payments = await prisma.vehiclePurchasePayment.findMany({
    where: {
      tenant_id: tenantId,
      method: { not: 'OFFSET' },
      vehicle_purchase: { site_id: { in: siteIds } },
      OR: paidOrCancelledIn(dateFrom, dateTo),
    },
    select: {
      id: true,
      paid_at: true,
      cancelled_at: true,
      amount: true,
      vehicle_purchase: {
        select: {
          site_id: true,
          purchase_number: true,
          vendor: { select: { name: true } },
          customer: {
            select: { company_name: true, first_name: true, last_name: true },
          },
        },
      },
    },
    orderBy: [{ paid_at: 'asc' }, { id: 'asc' }],
  });
  return payments.flatMap((payment) => {
    const { vendor, customer, ...purchase } = payment.vehicle_purchase;
    const seller =
      vendor?.name ??
      customer?.company_name ??
      [customer?.first_name, customer?.last_name].filter(Boolean).join(' ');
    return bookingsInPeriod(payment, isoDay(dateFrom), isoDay(dateTo)).map(
      (booking): NotExportedItem => ({
        id: booking.id,
        kind: 'SUPPLIER_PAYMENT',
        date: booking.date,
        siteId: purchase.site_id,
        reference: purchase.purchase_number,
        party: seller,
        quantity: null,
        amount: (booking.reversed
          ? payment.amount.neg()
          : payment.amount
        ).toFixed(2),
        discount: null,
        href: '/finance/payables?type=vehicle',
      }),
    );
  });
}

export async function loadSupplierPaymentItems(
  scope: NotExportedScope,
): Promise<NotExportedItem[]> {
  const [bills, vehicles] = await Promise.all([
    loadBillPaymentItems(scope),
    loadVehiclePaymentItems(scope),
  ]);
  return [...bills, ...vehicles];
}
