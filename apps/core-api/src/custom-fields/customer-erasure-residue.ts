import { Prisma, WorkshopRepairOrderStatus } from '@prisma/client';
import {
  findOtherEmailHolders,
  isHolderName,
  type EmailHolder,
} from '../customer/customer-shared-email.js';

/** Placeholder for the NOT NULL e-mail columns of an anonymised booking request. */
export const ERASED_BOOKING_EMAIL = 'anonymisiert@erased.invalid';
const ERASED_BOOKING_NAME = 'Anonymisiert';

/**
 * Online booking requests of a customer (AUT-2818): the ones that became one of the customer's orders, the ones
 * attached to such an order, and the ones sent with the customer's e-mail address. Every query carries `tenant_id`.
 */
async function findBookingRequestIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  customerEmail: string | null,
  erased: EmailHolder,
): Promise<string[]> {
  const sites = await tx.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  const orders = await tx.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      OR: [{ site_id: { in: sites.map((s) => s.id) } }, { site_id: null }],
    },
    select: { id: true, online_booking_request_id: true },
  });
  const ids = new Set(
    orders.flatMap((o) =>
      o.online_booking_request_id ? [o.online_booking_request_id] : [],
    ),
  );
  // Requests from other people who share this address (a household mailbox) are erased too: over-erasing is safe.
  // Not those under the name of another customer on that address (AUT-4311). A name the erased customer bears too
  // (a second record, a company's contact) is erased.
  const others = await findOtherEmailHolders(
    tx,
    tenantId,
    customerId,
    customerEmail,
  );
  const normalizedEmail = customerEmail?.trim().toLowerCase();
  const matches = await tx.workshopBookingRequest.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        ...(orders.length
          ? [{ attached_order_id: { in: orders.map((o) => o.id) } }]
          : []),
        ...(normalizedEmail ? [{ email_normalized: normalizedEmail }] : []),
      ],
    },
    select: {
      id: true,
      customer_name: true,
      attached_order_id: true,
      email_normalized: true,
    },
  });
  const ownOrderIds = new Set(orders.map((o) => o.id));
  for (const match of matches) {
    const own =
      match.attached_order_id !== null &&
      ownOrderIds.has(match.attached_order_id);
    const another =
      !isHolderName(match.customer_name, erased) &&
      others.some((o) => isHolderName(match.customer_name, o));
    if (own || !another) ids.add(match.id);
  }
  return [...ids];
}

/**
 * AUT-4548: the free text staff wrote about a customer on vehicle orders, also about a former customer. The history
 * keeps the customer ID only; signed PDFs are business records and stay.
 */
export async function anonymizeVehicleOrderTexts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: an erasure covers the records of every site
  await tx.vehicleOrder.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      deposit_note: { not: null },
    },
    data: { deposit_note: null },
  });
  // site-scope-exempt: an erasure covers the records of every site
  await tx.vehicleOrder.updateMany({
    where: {
      tenant_id: tenantId,
      customer_changes: {
        some: { customer_id: customerId, kind: 'CANCELLED' },
      },
      cancel_reason: { not: null },
    },
    data: { cancel_reason: ERASED_BOOKING_NAME },
  });
  await tx.vehicleOrderCustomerChange.updateMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    data: { reason: null },
  });
}

/**
 * AUT-4905: the callback number of the customer's orders, which may be one of their own numbers, and the intake
 * snapshot that repeats it. Open orders block the erasure, so no order still needs them. The audit rows of this
 * write leave both values out (AUTOMATIC_AUDIT_TABLES).
 */
export async function clearOrderCallbackPhones(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: an erasure covers the records of every site
  await tx.workshopOrder.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      OR: [
        { callback_phone: { not: null } },
        { intake_snapshot: { not: Prisma.DbNull } },
      ],
    },
    data: { callback_phone: null, intake_snapshot: Prisma.DbNull },
  });
}

/**
 * AUT-4909: a signed repair order is a business record and stays. A printed sheet that nobody signed goes, and so
 * does the free text of why work went ahead without a signature.
 */
export async function clearUnsignedRepairOrders(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: an erasure covers the records of every site
  await tx.workshopRepairOrder.deleteMany({
    where: {
      tenant_id: tenantId,
      status: WorkshopRepairOrderStatus.PRINTED,
      // The sheet names the payer too.
      workshop_order: {
        OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      },
    },
  });
  // site-scope-exempt: an erasure covers the records of every site
  await tx.workshopOrder.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      repair_order_waiver_reason: { not: null },
    },
    data: { repair_order_waiver_reason: null },
  });
}

/**
 * AUT-4530: who picked the parts up is a name, and the reason of a return (AUT-4534) is free text. The rest of
 * the delivery is a business record and stays.
 */
export async function anonymizeSalesDeliveries(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: an erasure covers the records of every site
  await tx.salesDelivery.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      picked_up_by: { not: null },
    },
    data: { picked_up_by: null },
  });
  await tx.salesDeliveryReturn.updateMany({
    where: {
      tenant_id: tenantId,
      delivery_line: { delivery: { customer_id: customerId } },
      reason: { not: null },
    },
    data: { reason: null },
  });
}

/** Removes name, e-mail, phone, free text and OTP hash of the customer's booking requests. */
export async function anonymizeBookingRequests(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  customerEmail: string | null,
  erased: EmailHolder,
): Promise<number> {
  const ids = await findBookingRequestIds(
    tx,
    tenantId,
    customerId,
    customerEmail,
    erased,
  );
  if (ids.length === 0) return 0;
  const result = await tx.workshopBookingRequest.updateMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    data: {
      customer_name: ERASED_BOOKING_NAME,
      email: ERASED_BOOKING_EMAIL,
      email_normalized: ERASED_BOOKING_EMAIL,
      phone: null,
      message: null,
      vehicle_label: null,
      otp_hash: null,
    },
  });
  return result.count;
}

/**
 * Rows of other persons name the customer as the holder of a shared e-mail (AUT-3476): by id, or,
 * for a holder from the same file, by customer number. Only those two keys are removed.
 */
async function redactImportRowReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  jobs: ReadonlyArray<{ id: string; source_system: string }>,
): Promise<void> {
  const mappings = await tx.externalIdMapping.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'CUSTOMER',
      entity_id: customerId,
    },
    select: { source_system: true, external_id: true },
  });
  const rows = await tx.importJobRow.findMany({
    where: {
      tenant_id: tenantId,
      import_job_id: { in: jobs.map((j) => j.id) },
      OR: [
        {
          normalized_json: {
            path: ['email_match', 'customer_id'],
            equals: customerId,
          },
        },
        ...mappings.map((mapping) => ({
          import_job_id: {
            in: jobs
              .filter((j) => j.source_system === mapping.source_system)
              .map((j) => j.id),
          },
          normalized_json: {
            path: ['email_match', 'external_id'],
            equals: mapping.external_id,
          },
        })),
      ],
    },
    select: { import_job_id: true, row_no: true, normalized_json: true },
  });
  for (const row of rows) {
    const kept = { ...(row.normalized_json as Prisma.JsonObject) };
    delete kept.email_match;
    delete kept.name_change;
    await tx.importJobRow.updateMany({
      where: {
        tenant_id: tenantId,
        import_job_id: row.import_job_id,
        row_no: row.row_no,
      },
      data: { normalized_json: kept },
    });
  }
}

/**
 * Clears the personal payload of the customer's import rows: the normalised row, the issue lists and the
 * before-snapshot. An UPDATE row without snapshot cannot be undone, so an undo never restores erased data.
 */
export async function anonymizeImportRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<number> {
  const jobs = await tx.importJob.findMany({
    where: { tenant_id: tenantId, entity_type: 'CUSTOMER' },
    select: { id: true, source_system: true },
  });
  if (jobs.length === 0) return 0;
  await redactImportRowReferences(tx, tenantId, customerId, jobs);
  const result = await tx.importJobRow.updateMany({
    where: {
      tenant_id: tenantId,
      import_job_id: { in: jobs.map((j) => j.id) },
      entity_id: customerId,
    },
    data: {
      normalized_json: Prisma.DbNull,
      before_snapshot_json: Prisma.DbNull,
      errors_json: Prisma.DbNull,
      warnings_json: Prisma.DbNull,
    },
  });
  return result.count;
}

/**
 * AUT-4283: all custom field values of the customer's workshop orders, whatever their personal data marker,
 * the order's state or whether the field is still active.
 */
export async function clearOrderCustomFields(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // site-scope-exempt: an erasure covers the records of every site
  await tx.workshopOrder.updateMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      NOT: { custom_fields: { equals: {} } },
    },
    data: { custom_fields: {} },
  });
}
