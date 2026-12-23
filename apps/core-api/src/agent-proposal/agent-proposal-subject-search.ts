import type { Prisma } from '@prisma/client';
import { vehicleSearchConditions } from '../customer/customer-search-where.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { isPlainRecord } from './agent-proposal-payload.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from '../workshop/workshop-customer-name-search.helpers.js';

const MAX_RECORD_MATCHES = 50;
/** Newest proposals whose payload text is compared; older ones match through their records only. */
const MAX_PAYLOAD_SCAN = 2000;
const MIN_PLATE_LENGTH = 3;

/** Actions whose payload itself names a customer or vehicle, which may not exist as a record. */
const SUBJECT_ACTION_TYPES = [
  'customer.create',
  'customer.update',
  'vehicle.create',
  'vehicle.update',
  'workshop.public_appointment',
];

/** Payload paths under which a proposal references an existing record. */
const CUSTOMER_REF_PATHS = [
  ['customer_id'],
  ['owner_customer_id'],
  ['fields', 'owner_customer_id'],
  ['changes', 'owner_customer_id'],
];

/** The payload objects that carry names, plates and VINs: flat, `fields`, `changes` and nested. */
function subjectSections(payload: unknown): Record<string, unknown>[] {
  if (!isPlainRecord(payload)) return [];
  const { fields, changes, customer, vehicle } = payload;
  return [payload, fields, changes, customer, vehicle].filter(isPlainRecord);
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

/** Proposals whose own payload names the search text, e.g. a customer or vehicle that is new. */
async function findPayloadMatches(
  prisma: PrismaService,
  tenantId: string,
  q: string,
): Promise<string[]> {
  const rows = await prisma.agentProposal.findMany({
    where: { tenant_id: tenantId, action_type: { in: SUBJECT_ACTION_TYPES } },
    select: { id: true, payload_json: true },
    orderBy: { createdAt: 'desc' },
    take: MAX_PAYLOAD_SCAN,
  });
  return rows
    .filter((row) => payloadMatchesSubject(row.payload_json, q))
    .map((row) => row.id);
}

const ids = (rows: ReadonlyArray<{ id: string }>) => rows.map((row) => row.id);

/** Existing customers, vehicles and invoices of the tenant that the search text means. */
async function findRecordMatches(
  prisma: PrismaService,
  tenantId: string,
  q: string,
) {
  const terms = splitSearchTerms(q);
  const customerIds = terms.length
    ? ids(
        await prisma.customer.findMany({
          where: {
            tenant_id: tenantId,
            AND: terms.map(customerNameTermWhere),
          },
          select: { id: true },
          take: MAX_RECORD_MATCHES,
        }),
      )
    : [];
  const vehicleOr: Prisma.VehicleWhereInput[] = [
    ...vehicleSearchConditions(q),
    ...(customerIds.length ? [{ customer_id: { in: customerIds } }] : []),
  ];
  const vehicleIds = vehicleOr.length
    ? ids(
        await prisma.vehicle.findMany({
          where: { tenant_id: tenantId, OR: vehicleOr },
          select: { id: true },
          take: MAX_RECORD_MATCHES,
        }),
      )
    : [];
  const invoiceOr: Prisma.InvoiceWhereInput[] = [
    ...(customerIds.length ? [{ customer_id: { in: customerIds } }] : []),
    ...(vehicleIds.length ? [{ vehicle_id: { in: vehicleIds } }] : []),
  ];
  const invoiceIds = invoiceOr.length
    ? ids(
        await prisma.invoice.findMany({
          where: { tenant_id: tenantId, OR: invoiceOr },
          select: { id: true },
          orderBy: { createdAt: 'desc' },
          take: MAX_RECORD_MATCHES,
        }),
      )
    : [];
  return { customerIds, vehicleIds, invoiceIds };
}

const referenceTo = (
  paths: readonly string[][],
  recordIds: readonly string[],
): Prisma.AgentProposalWhereInput[] =>
  recordIds.flatMap((id) =>
    paths.map((path) => ({ payload_json: { path, equals: id } })),
  );

/**
 * Extra OR conditions of the history search for proposals about customers,
 * vehicles, appointments and invoices. Every lookup is tenant-scoped.
 */
export async function findSubjectSearchWhere(
  prisma: PrismaService,
  tenantId: string,
  q: string,
): Promise<Prisma.AgentProposalWhereInput[]> {
  const [payloadMatchIds, records] = await Promise.all([
    findPayloadMatches(prisma, tenantId, q),
    findRecordMatches(prisma, tenantId, q),
  ]);
  return [
    ...(payloadMatchIds.length ? [{ id: { in: payloadMatchIds } }] : []),
    ...referenceTo(CUSTOMER_REF_PATHS, records.customerIds),
    ...referenceTo([['vehicle_id']], records.vehicleIds),
    ...referenceTo([['invoice_id']], records.invoiceIds),
  ];
}
