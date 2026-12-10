import type { Prisma } from '@prisma/client';
import type { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import {
  followUpEntrySelect,
  toFollowUpEntryResponse,
} from '../follow-up/follow-up.mapper.js';
import type {
  WorkshopEstimateListBaseRow,
  WorkshopEstimateListRowDto,
} from './dto/workshop-estimate-list-page.dto.js';

type ListContactClient = {
  customer: Pick<Prisma.TransactionClient['customer'], 'findMany'>;
  followUpEntry: Pick<Prisma.TransactionClient['followUpEntry'], 'findMany'>;
};

/**
 * Adds the phone (with call permission) of the customer and the current follow-up entry to the rows of the estimates
 * list (AUT-1929). Two batched reads per page plus the consent lookup, all scoped by `tenant_id`; the rows are
 * already limited to the active site by the list query.
 */
export async function attachEstimateListContact(
  db: ListContactClient,
  consent: Pick<CustomerConsentService, 'loadPhonePickerlConsentByCustomerIds'>,
  tenantId: string,
  rows: WorkshopEstimateListBaseRow[],
): Promise<WorkshopEstimateListRowDto[]> {
  if (rows.length === 0) return [];
  const customerIds = [
    ...new Set(
      rows.flatMap((row) => (row.customer_id ? [row.customer_id] : [])),
    ),
  ];
  const [customers, entries, consentByCustomer] = await Promise.all([
    customerIds.length === 0
      ? Promise.resolve([])
      : db.customer.findMany({
          where: { tenant_id: tenantId, id: { in: customerIds } },
          select: { id: true, phone: true },
        }),
    db.followUpEntry.findMany({
      where: {
        tenant_id: tenantId,
        is_current: true,
        workshop_estimate_version_id: {
          in: rows.map((row) => row.version_id),
        },
      },
      select: {
        ...followUpEntrySelect,
        workshop_estimate_version_id: true,
      },
    }),
    consent.loadPhonePickerlConsentByCustomerIds(tenantId, customerIds),
  ]);
  const phoneByCustomer = new Map(customers.map((c) => [c.id, c.phone]));
  const entryByVersion = new Map(
    entries.map((entry) => [entry.workshop_estimate_version_id, entry]),
  );
  return rows.map((row) => {
    const entry = entryByVersion.get(row.version_id);
    const phone = row.customer_id
      ? (phoneByCustomer.get(row.customer_id)?.trim() ?? null)
      : null;
    return {
      ...row,
      customer_phone: phone || null,
      phone_consent_allowed: row.customer_id
        ? (consentByCustomer.get(row.customer_id) ?? false)
        : false,
      follow_up: entry ? toFollowUpEntryResponse(entry) : null,
    };
  });
}
