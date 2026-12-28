import type { Prisma } from '@prisma/client';
import { listCursorInvalidException } from '../common/list-cursor/list-cursor.codec.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import { effectiveEstimateStatus } from './workshop-estimate-version-expiry.js';
import type {
  ListSiteEstimateVersionsPageRequest,
  SiteEstimateVersionListRow,
} from './workshop-estimate-version-site-list.read.types.js';
import {
  buildSiteEstimateVersionsPageWhere,
  decodeEstimateKeysetCursor,
  encodeEstimateKeysetCursor,
} from './workshop-estimate-version-site-list.read.support.js';

const LIST_CUSTOMER_SELECT = {
  id: true,
  company_name: true,
  first_name: true,
  last_name: true,
} satisfies Prisma.CustomerSelect;

export const ESTIMATE_VERSION_SITE_LIST_SELECT = {
  id: true,
  version: true,
  status: true,
  createdAt: true,
  sent_at: true,
  valid_until: true,
  total_net: true,
  total_gross: true,
  overruns: {
    take: 1,
    select: { notified_at: true, notified_amount_gross: true },
  },
  approvals: {
    where: { revoked_at: null },
    orderBy: [{ decided_at: 'desc' }],
    take: 1,
    select: {
      decided_at: true,
      channel: true,
    },
  },
  estimate: {
    select: {
      estimate_number: true,
      workshop_order_id: true,
      site_id: true,
      workshop_order: {
        select: {
          customer_id: true,
          order_number: true,
          customer: { select: LIST_CUSTOMER_SELECT },
          approver_kind: true,
          bill_to_customer: { select: LIST_CUSTOMER_SELECT },
          approver_customer: { select: LIST_CUSTOMER_SELECT },
          vehicle: { select: { plate: true } },
        },
      },
    },
  },
} satisfies Prisma.WorkshopEstimateVersionSelect;

export type SelectedEstimateVersionListRow =
  Prisma.WorkshopEstimateVersionGetPayload<{
    select: typeof ESTIMATE_VERSION_SITE_LIST_SELECT;
  }>;

/** AUT-4588: the row names, and is called for, whoever got the estimate. */
function toListOrder(
  order: SelectedEstimateVersionListRow['estimate']['workshop_order'],
): SiteEstimateVersionListRow['estimate']['workshop_order'] {
  const recipient = resolveEstimateRecipient(order);
  return {
    customer_id: recipient?.id ?? order.customer_id,
    order_number: order.order_number,
    customer: recipient,
    vehicle: order.vehicle,
  };
}

export function mapEstimateVersionListRow(
  row: SelectedEstimateVersionListRow,
  now: Date,
): SiteEstimateVersionListRow {
  return {
    id: row.id,
    version: row.version,
    created_at: row.createdAt,
    valid_until: row.valid_until,
    status: effectiveEstimateStatus(row, now),
    sent_at: row.sent_at,
    decided_at: row.approvals[0]?.decided_at ?? null,
    channel: row.approvals[0]?.channel ?? null,
    total_net: row.total_net,
    total_gross: row.total_gross,
    overrun: row.overruns[0] ?? null,
    estimate: {
      ...row.estimate,
      workshop_order: toListOrder(row.estimate.workshop_order),
    },
  };
}

export async function querySiteEstimateVersionsPage(
  prisma: PrismaService,
  scope: EstimateScope,
  request: ListSiteEstimateVersionsPageRequest,
  now: Date = new Date(),
): Promise<{ rows: SiteEstimateVersionListRow[]; nextCursor: string | null }> {
  const decodedCursor =
    request.cursor === undefined
      ? undefined
      : decodeEstimateKeysetCursor(request.cursor);
  if (request.cursor !== undefined && !decodedCursor) {
    throw listCursorInvalidException();
  }

  const where = buildSiteEstimateVersionsPageWhere(
    scope,
    request,
    decodedCursor ?? undefined,
    now,
  );

  const take = request.pageSize + 1;
  const rows = await prisma.workshopEstimateVersion.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
    select: ESTIMATE_VERSION_SITE_LIST_SELECT,
  });

  const hasMore = rows.length > request.pageSize;
  const pageRows = hasMore ? rows.slice(0, request.pageSize) : rows;
  const mapped: SiteEstimateVersionListRow[] = pageRows.map((row) =>
    mapEstimateVersionListRow(row, now),
  );

  const last = pageRows[pageRows.length - 1];
  return {
    rows: mapped,
    nextCursor:
      hasMore && last
        ? encodeEstimateKeysetCursor({ createdAt: last.createdAt, id: last.id })
        : null,
  };
}
