import type { Prisma } from '@prisma/client';
import type { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import {
  followUpEntrySelectForTenant,
  toFollowUpEntryResponse,
} from '../follow-up/follow-up.mapper.js';
import {
  isPhoneCallAllowed,
  type PhoneContactState,
} from '../customer-consent/phone-call-permission.js';
import { furtherPhonesField } from '../customer/customer-phones.js';
import { estimateFollowUpCallBlockReason } from './workshop-estimate-follow-up-call.js';
import type {
  WorkshopEstimateListBaseRow,
  WorkshopEstimateListRowDto,
} from './dto/workshop-estimate-list-page.dto.js';

type ListContactClient = {
  customer: Pick<Prisma.TransactionClient['customer'], 'findMany'>;
  followUpEntry: Pick<Prisma.TransactionClient['followUpEntry'], 'findMany'>;
  workshopEstimateVersion: Pick<
    Prisma.TransactionClient['workshopEstimateVersion'],
    'findMany'
  >;
  staffTask: Pick<Prisma.TransactionClient['staffTask'], 'findMany'>;
};

/**
 * Adds the phone (with call permission) of the customer and the current follow-up entry to the rows of the estimates
 * list (AUT-1929). Two batched reads per page plus the consent lookup, all scoped by `tenant_id`; the rows are
 * already limited to the active site by the list query.
 */
export async function attachEstimateListContact(
  db: ListContactClient,
  consent: Pick<CustomerConsentService, 'loadPhoneContactStateByCustomerIds'>,
  tenantId: string,
  siteId: string,
  rows: WorkshopEstimateListBaseRow[],
  now: Date = new Date(),
): Promise<WorkshopEstimateListRowDto[]> {
  if (rows.length === 0) return [];
  const customerIds = [
    ...new Set(
      rows.flatMap((row) => (row.customer_id ? [row.customer_id] : [])),
    ),
  ];
  const [customers, entries, stateByCustomer, requested, questions] =
    await Promise.all([
      customerIds.length === 0
        ? Promise.resolve([])
        : db.customer.findMany({
            where: { tenant_id: tenantId, id: { in: customerIds } },
            select: { id: true, phone: true, further_phones: true },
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
          ...followUpEntrySelectForTenant(tenantId),
          workshop_estimate_version_id: true,
        },
      }),
      consent.loadPhoneContactStateByCustomerIds(tenantId, customerIds, siteId),
      db.workshopEstimateVersion.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: rows.map((row) => row.version_id) },
        },
        select: {
          id: true,
          estimate: { select: { requested_by_customer: true } },
        },
      }),
      db.staffTask.findMany({
        where: {
          tenant_id: tenantId,
          workshop_estimate_version_id: {
            in: rows.map((row) => row.version_id),
          },
        },
        orderBy: { created_at: 'asc' },
        select: { workshop_estimate_version_id: true, text: true },
      }),
    ]);
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const requestedByVersion = new Map(
    requested.map((v) => [v.id, v.estimate.requested_by_customer]),
  );
  const entryByVersion = new Map(
    entries.map((entry) => [entry.workshop_estimate_version_id, entry]),
  );
  return rows.map((row) => {
    const entry = entryByVersion.get(row.version_id);
    const customer = row.customer_id
      ? customerById.get(row.customer_id)
      : undefined;
    const call = followUpCallFields(
      row,
      row.customer_id ? stateByCustomer.get(row.customer_id) : 'BLOCKED',
      requestedByVersion.get(row.version_id),
      now,
    );
    return {
      ...row,
      customer_phone: customer?.phone?.trim() || null,
      ...furtherPhonesField(customer ?? {}),
      ...call,
      follow_up: entry ? toFollowUpEntryResponse(entry) : null,
      customer_questions: questions
        .filter((q) => q.workshop_estimate_version_id === row.version_id)
        .map((q) => q.text),
    };
  });
}

/** Call permission fields of one row: an estimate the customer did not ask for is no follow-up purpose (AUT-2539). */
function followUpCallFields(
  row: Pick<WorkshopEstimateListBaseRow, 'valid_until' | 'created_at'>,
  stateOrUndefined: PhoneContactState | undefined,
  requestedOrUndefined: boolean | undefined,
  now: Date,
) {
  const state = stateOrUndefined ?? 'UNKNOWN';
  const requestedByCustomer = requestedOrUndefined ?? true;
  return {
    phone_contact: state,
    phone_consent_allowed: isPhoneCallAllowed(
      state,
      requestedByCustomer ? 'KVA_FOLLOW_UP' : 'OFFER',
    ),
    requested_by_customer: requestedByCustomer,
    follow_up_call_block_reason: estimateFollowUpCallBlockReason({
      state,
      requestedByCustomer,
      valid_until: row.valid_until ? new Date(row.valid_until) : null,
      created_at: new Date(row.created_at),
      now,
    }),
  };
}
