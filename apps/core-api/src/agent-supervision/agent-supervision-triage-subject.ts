import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { workshopOrderIdFromRecordLink } from '../workshop/workshop-order-communications.js';
import type { SupervisionTriageCandidate } from './agent-supervision-triage-order.js';
import type { AgentSupervisionTriageSubjectDto } from './dto/agent-supervision-triage.dto.js';

const CUSTOMER_SELECT = {
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
  phone: true,
} as const;

const ORDER_SELECT = {
  id: true,
  order_number: true,
  callback_phone: true,
  customer: { select: CUSTOMER_SELECT },
  vehicle: { select: { plate: true } },
  site_id: true,
  site: { select: { name: true } },
} as const;

const clean = (value: string | null | undefined) => value?.trim() || null;

/** The site's name when the record is not in the active site, else null. */
const otherSiteName = (
  siteId: string | null,
  site: { name: string } | null,
  activeSiteId: string | null,
) => (siteId === activeSiteId ? null : clean(site?.name));

/**
 * Who and what each hint is about (customer, phone, plate, order, loaner, and
 * the site when it is not the active one), keyed by `entity_id`. Tenant- and site-scoped; agent proposals name their
 * subject on their own card.
 */
export async function loadTriageSubjects(
  prisma: PrismaService,
  tenantId: string,
  siteIds: readonly string[],
  activeSiteId: string | null,
  items: readonly SupervisionTriageCandidate[],
): Promise<Map<string, AgentSupervisionTriageSubjectDto>> {
  const bookingIds = items
    .filter((item) => item.kind === 'OVERDUE_LOANER')
    .map((item) => item.entity_id);
  const orderItems = items.flatMap((item) => {
    const orderId = workshopOrderIdFromRecordLink(item.record_link);
    return orderId ? [{ entityId: item.entity_id, orderId }] : [];
  });
  const [bookings, orders] = await Promise.all([
    bookingIds.length
      ? prisma.loanerBooking.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: bookingIds },
            loaner_vehicle: { site_id: { in: [...siteIds] } },
          },
          select: {
            id: true,
            customer: { select: CUSTOMER_SELECT },
            loaner_vehicle: {
              select: {
                display_name: true,
                site_id: true,
                site: { select: { name: true } },
                vehicle: { select: { plate: true } },
              },
            },
            workshop_order: { select: ORDER_SELECT },
          },
        })
      : [],
    orderItems.length
      ? prisma.workshopOrder.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: orderItems.map((item) => item.orderId) },
            site_id: { in: [...siteIds] },
          },
          select: ORDER_SELECT,
        })
      : [],
  ]);

  const result = new Map<string, AgentSupervisionTriageSubjectDto>();
  for (const booking of bookings) {
    const order = booking.workshop_order;
    result.set(booking.id, {
      customer_name: formatCustomerName(booking.customer),
      customer_phone: clean(booking.customer.phone),
      vehicle_plate: clean(order?.vehicle.plate),
      order_number: clean(order?.order_number),
      loaner_name: booking.loaner_vehicle.display_name,
      loaner_plate: clean(booking.loaner_vehicle.vehicle.plate),
      other_site_name: otherSiteName(
        booking.loaner_vehicle.site_id,
        booking.loaner_vehicle.site,
        activeSiteId,
      ),
    });
  }
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  for (const { entityId, orderId } of orderItems) {
    const order = ordersById.get(orderId);
    if (!order) continue;
    result.set(entityId, {
      customer_name: formatCustomerName(order.customer),
      customer_phone:
        clean(order.callback_phone) ?? clean(order.customer?.phone),
      vehicle_plate: clean(order.vehicle.plate),
      order_number: clean(order.order_number),
      loaner_name: null,
      loaner_plate: null,
      other_site_name: otherSiteName(order.site_id, order.site, activeSiteId),
    });
  }
  return result;
}
