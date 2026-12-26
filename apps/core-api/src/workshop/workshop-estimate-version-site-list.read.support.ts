import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import { localDateStartUtc } from './workshop-kpi-reports.math.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import type { ListSiteEstimateVersionsPageRequest } from './workshop-estimate-version-site-list.read.types.js';

export function nextIsoDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function siteLocalSentRange(
  from: string | undefined,
  to: string | undefined,
  timeZone: string,
): { gte: Date; lt: Date } | null {
  if (!from || !to) {
    return null;
  }
  return {
    gte: localDateStartUtc(from, timeZone),
    lt: localDateStartUtc(nextIsoDate(to), timeZone),
  };
}

/** Newest created first: a draft has no sent date, so the list is keyed on the creation time, which every version has. */
export type EstimateKeysetCursor = {
  created_at: string;
  id: string;
};

export function encodeEstimateKeysetCursor(row: {
  createdAt: Date;
  id: string;
}): string {
  return Buffer.from(
    JSON.stringify({ created_at: row.createdAt.toISOString(), id: row.id }),
    'utf8',
  ).toString('base64url');
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeEstimateKeysetCursor(
  cursor: string,
): EstimateKeysetCursor | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as EstimateKeysetCursor;
    if (typeof parsed.id !== 'string' || !UUID_PATTERN.test(parsed.id)) {
      return null;
    }
    if (
      typeof parsed.created_at !== 'string' ||
      Number.isNaN(new Date(parsed.created_at).getTime())
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function effectiveStatusWhere(
  status: WorkshopEstimateStatus,
  now: Date,
): Prisma.WorkshopEstimateVersionWhereInput {
  if (status === WorkshopEstimateStatus.EXPIRED) {
    return {
      OR: [
        { status: WorkshopEstimateStatus.EXPIRED },
        {
          status: WorkshopEstimateStatus.SENT,
          valid_until: { lt: now },
        },
      ],
    };
  }
  if (status === WorkshopEstimateStatus.SENT) {
    return {
      status: WorkshopEstimateStatus.SENT,
      OR: [{ valid_until: null }, { valid_until: { gte: now } }],
    };
  }
  return { status };
}

/**
 * AUT-4588: the orders of a customer for the list's filter and search: whoever got the estimate (the payer or contact
 * that approves, which the row names) and still the order's customer (the driver). Matches the fallback of
 * `resolveEstimateRecipient`: without the chosen record the order's customer matches anyway.
 */
export function estimateCustomerWhere(
  match: Prisma.CustomerWhereInput,
): Prisma.WorkshopOrderWhereInput {
  return {
    OR: [
      { customer: { is: match } },
      { approver_kind: 'PAYER', bill_to_customer: { is: match } },
      { approver_kind: 'CONTACT', approver_customer: { is: match } },
    ],
  };
}

export function buildSiteEstimateVersionsPageWhere(
  scope: EstimateScope,
  request: ListSiteEstimateVersionsPageRequest,
  decodedCursor: EstimateKeysetCursor | undefined,
  now: Date,
): Prisma.WorkshopEstimateVersionWhereInput {
  const sentRange = siteLocalSentRange(
    request.sentFrom,
    request.sentTo,
    request.timeZone,
  );
  const base: Prisma.WorkshopEstimateVersionWhereInput = {
    tenant_id: scope.tenantId,
    estimate: {
      site_id: scope.siteId,
      ...(request.orderId ? { workshop_order_id: request.orderId } : {}),
      workshop_order: request.customerId
        ? estimateCustomerWhere({
            id: request.customerId,
            tenant_id: scope.tenantId,
          })
        : undefined,
    },
    ...(sentRange
      ? {
          sent_at: {
            gte: sentRange.gte,
            lt: sentRange.lt,
          },
        }
      : {}),
  };
  const andParts: Prisma.WorkshopEstimateVersionWhereInput[] = [base];
  if (request.status && request.status.length > 0) {
    andParts.push({
      OR: request.status.map((status) => effectiveStatusWhere(status, now)),
    });
  } else if (request.excludeSuperseded) {
    andParts.push({ status: { not: WorkshopEstimateStatus.SUPERSEDED } });
  }
  if (request.deviatingVersionIds) {
    andParts.push(deviatingWhere(request.deviatingVersionIds));
  }
  if (decodedCursor) {
    andParts.push(keysetAfterCursor(decodedCursor));
  }
  return andParts.length === 1 ? andParts[0] : { AND: andParts };
}

/** The approved versions of the deviation filter (AUT-1928); the ids come from `findDeviatingVersionIds`. */
export function deviatingWhere(
  versionIds: string[],
): Prisma.WorkshopEstimateVersionWhereInput {
  return { status: WorkshopEstimateStatus.APPROVED, id: { in: versionIds } };
}

export function keysetAfterCursor(
  cursor: EstimateKeysetCursor,
): Prisma.WorkshopEstimateVersionWhereInput {
  const createdAt = new Date(cursor.created_at);
  return {
    OR: [
      { createdAt: { lt: createdAt } },
      { createdAt, id: { lt: cursor.id } },
    ],
  };
}
