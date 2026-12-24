import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Art. 15 records linked by entity type and id instead of a customer column (AUT-4414): e-mails sent to the
 * customer, import rows and the customer's numbers in previous systems.
 */
type Scope = {
  prisma: PrismaService;
  tenantId: string;
  customerId: string;
};

/** Links in a mail can carry access tokens (estimate approval, signing). */
const withoutLinks = (body: string | null) =>
  body?.replace(/https?:\/\/[^\s"'<>]+/g, '[link]') ?? null;

/**
 * Same ownership guard as the activity view: never a mail of another customer's order or record. An address
 * match alone counts only for a mail that belongs to no order and no record. The mails of the customer's own
 * booking requests went to the requester, so they count even on another customer's order.
 */
export async function fetchCustomerEmails(
  { prisma, tenantId, customerId }: Scope,
  email: string | null,
  owned: {
    bookingRequestIds: string[];
    tyreSetIds: string[];
    disposalMailIds: string[];
  },
) {
  const mails = await prisma.notificationOutbox.findMany({
    where: {
      tenant_id: tenantId,
      channel: 'EMAIL',
      recipient_kind: 'CUSTOMER',
      AND: [
        {
          OR: [
            { workshop_order_id: null },
            { workshop_order: { customer_id: customerId } },
            {
              source_entity_type: 'WorkshopBookingRequest',
              source_entity_id: { in: owned.bookingRequestIds },
            },
          ],
        },
        {
          OR: [
            { source_entity_type: 'Customer', source_entity_id: customerId },
            {
              workshop_order: { customer_id: customerId },
              OR: [
                { source_entity_type: null },
                {
                  source_entity_type: {
                    notIn: ['Customer', 'WorkshopBookingRequest'],
                  },
                },
              ],
            },
            {
              source_entity_type: 'WorkshopBookingRequest',
              source_entity_id: { in: owned.bookingRequestIds },
            },
            {
              source_entity_type: 'TyreSet',
              source_entity_id: { in: owned.tyreSetIds },
              // A disposal confirmation belongs to who agreed, not to who owns the set now (AUT-4168).
              event_type: { not: 'TYRE_DISPOSAL_CONFIRMATION' },
            },
            { id: { in: owned.disposalMailIds } },
            ...(email
              ? [
                  {
                    workshop_order_id: null,
                    source_entity_type: null,
                    recipient_email: {
                      equals: email,
                      mode: 'insensitive' as const,
                    },
                  },
                ]
              : []),
          ],
        },
      ],
    },
    select: {
      id: true,
      event_type: true,
      recipient_email: true,
      subject: true,
      body: true,
      body_purged_at: true,
      status: true,
      createdAt: true,
      accepted_at: true,
      failed_at: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  return mails.map((mail) => ({ ...mail, body: withoutLinks(mail.body) }));
}

/**
 * Another customer who holds the same address is named in `email_match` and `name_change`; they are never
 * disclosed. The address itself was imported for this person and stays.
 */
function withoutOtherHolder(row: unknown) {
  if (typeof row !== 'object' || row === null) return row;
  const { email_match: match, email } = row as {
    email_match?: { email?: unknown };
    email?: unknown;
  };
  const own = Object.fromEntries(
    Object.entries(row).filter(
      ([key]) => key !== 'email_match' && key !== 'name_change',
    ),
  );
  return match?.email ? { ...own, email: email ?? match.email } : own;
}

export async function fetchImportRecords({
  prisma,
  tenantId,
  customerId,
}: Scope) {
  // Records merged into this one keep their id on their import rows, as the erasure does.
  const merged = await prisma.customerMerge.findMany({
    where: { tenant_id: tenantId, target_customer_id: customerId },
    select: { source_customer_id: true },
  });
  const ids = [customerId, ...merged.map((m) => m.source_customer_id)];
  const [rows, externalIds] = await Promise.all([
    prisma.importJobRow.findMany({
      where: {
        tenant_id: tenantId,
        entity_id: { in: ids },
        import_job: { entity_type: 'CUSTOMER' },
      },
      select: {
        row_no: true,
        external_id: true,
        action: true,
        normalized_json: true,
        before_snapshot_json: true,
        import_job: { select: { source_system: true, file_name: true } },
      },
    }),
    prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'CUSTOMER',
        entity_id: customerId,
      },
      select: { source_system: true, external_id: true, createdAt: true },
    }),
  ]);
  return {
    import_rows: rows.map((row) => ({
      ...row,
      normalized_json: withoutOtherHolder(row.normalized_json),
      before_snapshot_json: withoutOtherHolder(row.before_snapshot_json),
    })),
    external_ids: externalIds,
  };
}
