import type { Prisma } from '@prisma/client';
import { vehicleSearchConditions } from '../customer/customer-search-where.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { isPlainRecord } from './agent-proposal-payload.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from '../workshop/workshop-customer-name-search.helpers.js';

const SCAN_BATCH_SIZE = 1000;
const MIN_PLATE_LENGTH = 3;

/** Actions whose payload itself names a customer or vehicle, which may not exist as a record. */
const SUBJECT_ACTION_TYPES = new Set([
  'customer.create',
  'customer.update',
  'vehicle.create',
  'vehicle.update',
  'workshop.public_appointment',
  'registration_intake.apply',
]);

/** The payload objects that carry names, plates and VINs: flat, `fields`, `changes` and nested. */
function subjectSections(payload: unknown): Record<string, unknown>[] {
  if (!isPlainRecord(payload)) return [];
  const { fields, changes, customer, vehicle, holder } = payload;
  return [payload, fields, changes, customer, vehicle, holder].filter(
    isPlainRecord,
  );
}

function textsOf(
  sections: Record<string, unknown>[],
  keys: readonly string[],
): string[] {
  return sections.flatMap((section) =>
    keys.flatMap((key) => {
      const value = section[key];
      return typeof value === 'string' ? [value] : [];
    }),
  );
}

/** Name words, plate (spaces, hyphens and dots ignored) or VIN written in a payload. */
export function payloadMatchesSubject(payload: unknown, q: string): boolean {
  const sections = subjectSections(payload);
  const names = textsOf(sections, [
    'first_name',
    'last_name',
    'company_name',
    'name',
  ])
    .join(' ')
    .toLowerCase();
  const terms = splitSearchTerms(q);
  if (
    terms.length > 0 &&
    terms.every((term) => names.includes(term.toLowerCase()))
  ) {
    return true;
  }
  const fragment = normalizePlate(q);
  if (!fragment || fragment.length < MIN_PLATE_LENGTH) return false;
  return textsOf(sections, ['plate', 'vin']).some((value) =>
    normalizePlate(value)?.includes(fragment),
  );
}

/** The existing records a payload references (owner and ownership change count as customer). */
function readReferences(payload: unknown) {
  const sections = subjectSections(payload);
  const correction = isPlainRecord(payload)
    ? payload.ownership_correction
    : undefined;
  return {
    customerIds: textsOf(
      isPlainRecord(correction) ? [...sections, correction] : sections,
      [
        'customer_id',
        'owner_customer_id',
        'expected_customer_id',
        'next_customer_id',
      ],
    ),
    vehicleIds: textsOf(sections, ['vehicle_id']),
    invoiceIds: textsOf(sections, ['invoice_id']),
  };
}

type References = ReturnType<typeof readReferences> & { proposalId: string };

/**
 * Reads every proposal of the filtered history once: matches on the payload's
 * own text, and collects the referenced records for the lookup afterwards.
 */
async function scanProposals(
  prisma: PrismaService,
  where: Prisma.AgentProposalWhereInput,
  q: string,
) {
  const textMatchIds: string[] = [];
  const references: References[] = [];
  let cursorId: string | undefined;
  for (;;) {
    const batch = await prisma.agentProposal.findMany({
      where,
      select: { id: true, action_type: true, payload_json: true },
      orderBy: { id: 'asc' },
      take: SCAN_BATCH_SIZE,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    for (const row of batch) {
      if (
        SUBJECT_ACTION_TYPES.has(row.action_type) &&
        payloadMatchesSubject(row.payload_json, q)
      ) {
        textMatchIds.push(row.id);
      }
      references.push({
        proposalId: row.id,
        ...readReferences(row.payload_json),
      });
    }
    if (batch.length < SCAN_BATCH_SIZE) break;
    cursorId = batch[batch.length - 1]?.id;
  }
  return { textMatchIds, references };
}

/** The search conditions per record type; `null` when the text cannot mean one. */
function recordConditions(q: string) {
  const terms = splitSearchTerms(q);
  const name: Prisma.CustomerWhereInput | null = terms.length
    ? { AND: terms.map(customerNameTermWhere) }
    : null;
  const vehicleOr: Prisma.VehicleWhereInput[] = [
    ...vehicleSearchConditions(q),
    ...(name ? [{ customer: name }] : []),
  ];
  const invoiceOr: Prisma.InvoiceWhereInput[] = [
    ...(name ? [{ customer: name }] : []),
    ...(vehicleOr.length ? [{ vehicle: { OR: vehicleOr } }] : []),
  ];
  return {
    customer: name,
    vehicle: vehicleOr.length ? { OR: vehicleOr } : null,
    invoice: invoiceOr.length ? { OR: invoiceOr } : null,
  };
}

/** Looks up which of the referenced ids meet the condition, within the tenant. */
async function matchingIds<Where extends object>(
  find: (args: {
    where: Where & { tenant_id: string; id: { in: string[] } };
    select: { id: true };
  }) => Promise<Array<{ id: string }>>,
  tenantId: string,
  ids: string[],
  condition: Where | null,
): Promise<Set<string>> {
  if (!condition || ids.length === 0) return new Set();
  const rows = await find({
    where: { ...condition, tenant_id: tenantId, id: { in: ids } },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

/**
 * Which of the referenced customers, vehicles and invoices the search text
 * means. Only referenced ids are checked, so no result limit can hide a match.
 */
async function matchReferencedRecords(
  prisma: PrismaService,
  tenantId: string,
  q: string,
  references: readonly References[],
) {
  const referenced = (key: 'customerIds' | 'vehicleIds' | 'invoiceIds') => [
    ...new Set(references.flatMap((reference) => reference[key])),
  ];
  const conditions = recordConditions(q);
  const [customerIds, vehicleIds, invoiceIds] = await Promise.all([
    matchingIds(
      (args) => prisma.customer.findMany(args),
      tenantId,
      referenced('customerIds'),
      conditions.customer,
    ),
    matchingIds(
      (args) => prisma.vehicle.findMany(args),
      tenantId,
      referenced('vehicleIds'),
      conditions.vehicle,
    ),
    matchingIds(
      (args) => prisma.invoice.findMany(args),
      tenantId,
      referenced('invoiceIds'),
      conditions.invoice,
    ),
  ]);
  return { customerIds, vehicleIds, invoiceIds };
}

/**
 * Extra OR condition of the history search for proposals about customers,
 * vehicles, appointments and invoices. `filter` is the list filter without the
 * search text (status, created range). Every lookup is tenant-scoped.
 */
export async function findSubjectSearchWhere(
  prisma: PrismaService,
  tenantId: string,
  q: string,
  filter: Prisma.AgentProposalWhereInput = {},
): Promise<Prisma.AgentProposalWhereInput[]> {
  const { textMatchIds, references } = await scanProposals(
    prisma,
    { ...filter, tenant_id: tenantId },
    q,
  );
  const records = await matchReferencedRecords(prisma, tenantId, q, references);
  const matched = new Set(textMatchIds);
  for (const reference of references) {
    if (
      reference.customerIds.some((id) => records.customerIds.has(id)) ||
      reference.vehicleIds.some((id) => records.vehicleIds.has(id)) ||
      reference.invoiceIds.some((id) => records.invoiceIds.has(id))
    ) {
      matched.add(reference.proposalId);
    }
  }
  return matched.size ? [{ id: { in: [...matched] } }] : [];
}
