import { AgentProposalStatus, type Prisma } from '@prisma/client';
import { vehicleSearchConditions } from '../customer/customer-search-where.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from '../workshop/workshop-customer-name-search.helpers.js';
import type { QueryAgentProposalsDto } from './dto/agent-proposal.dto.js';

/** Order id keys the executor reads; the search matches proposals on these. */
const ORDER_ID_PATHS = [
  'workshop_order_id',
  'order_id',
  'workshopOrderId',
  'orderId',
] as const;
/** Payload paths that carry the human-readable proposal text. */
const TEXT_PATHS: string[][] = [
  ['description'],
  ['line_item', 'description'],
  ['title'],
  ['finding'],
];

/**
 * Order search conditions: order number, plate or customer name. Every word of
 * the query must hit a name column, so a full name like "Max Mustermann" matches.
 */
export function buildOrderSearchWhere(
  q: string,
): Prisma.WorkshopOrderWhereInput[] {
  const contains = { contains: q, mode: 'insensitive' as const };
  const terms = splitSearchTerms(q);
  const vehicle = vehicleSearchConditions(q);
  return [
    { order_number: contains },
    { vehicle: { plate: contains } },
    // Plate without regard to spaces and hyphens, and VIN.
    ...(vehicle.length > 0 ? [{ vehicle: { OR: vehicle } }] : []),
    ...(terms.length > 0
      ? [{ customer: { AND: terms.map(customerNameTermWhere) } }]
      : []),
  ];
}

/** Whether the payload names one of the orders, under any key the executor reads. */
export function isProposalOfOrders(
  payload: Prisma.JsonValue,
  orderIds: ReadonlySet<string>,
): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  return ORDER_ID_PATHS.some((key) => {
    const value = payload[key];
    return typeof value === 'string' && orderIds.has(value);
  });
}

/**
 * Tenant-independent part of the list filter: status, created range and the
 * search in the proposal's own text. `subjectMatches` are the customer, vehicle
 * and invoice conditions of `findSubjectSearchWhere`; order matches are added by
 * the caller.
 */
export function buildProposalFilterWhere(
  query: QueryAgentProposalsDto,
  subjectMatches: readonly Prisma.AgentProposalWhereInput[] = [],
): Prisma.AgentProposalWhereInput {
  const where: Prisma.AgentProposalWhereInput = {};
  if (query.status) {
    // An approval is stored as EXECUTED once it ran, so "approved" covers both.
    where.status =
      query.status === AgentProposalStatus.APPROVED
        ? { in: [AgentProposalStatus.APPROVED, AgentProposalStatus.EXECUTED] }
        : query.status;
  }
  if (query.created_from || query.created_to) {
    where.createdAt = {
      ...(query.created_from ? { gte: new Date(query.created_from) } : {}),
      ...(query.created_to ? { lt: new Date(query.created_to) } : {}),
    };
  }
  if (query.ids?.length) {
    where.id = { in: [...query.ids] };
  }
  if (query.q) {
    where.OR = [
      { reason: { contains: query.q, mode: 'insensitive' } },
      { action_type: { contains: query.q, mode: 'insensitive' } },
      ...TEXT_PATHS.map((path) => ({
        payload_json: { path, string_contains: query.q },
      })),
      ...subjectMatches,
    ];
  }
  return where;
}
