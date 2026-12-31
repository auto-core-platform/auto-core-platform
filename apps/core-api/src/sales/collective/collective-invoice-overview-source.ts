import { NotFoundException } from '@nestjs/common';
import { SalesOrderStatus, type Customer, type Prisma } from '@prisma/client';
import { monthRange, pageAt, pagesOf } from '../delivery/delivery-groups.js';
import { billableCustomerName } from '../invoice-backlog.service.js';
import {
  DELIVERY_SELECT,
  SITE_SELECT,
  toCollectiveSource,
  type CollectiveSite,
  type CollectiveSource,
  type StoredDelivery,
} from './collective-invoice-source.js';

/** Groups of recipient and site on one page. */
const MAX_PAGE_GROUPS = 100;

export interface CollectiveOverviewScope {
  tenantId: string;
  authorizedSiteIds: string[];
  legalEntityId: string;
  /** YYYY-MM */
  month: string;
  page: number;
}

export interface CollectiveOverviewPage {
  page: number;
  pageCount: number;
  /** Of all pages. */
  groupCount: number;
  sources: CollectiveSource[];
}

interface OverviewGroup {
  recipient: Customer;
  site: CollectiveSite;
  deliveryCount: number;
}

const keyOf = (recipientId: string, siteId: string) =>
  `${recipientId}|${siteId}`;

function byRecipientAndSite(left: OverviewGroup, right: OverviewGroup): number {
  const leftName = billableCustomerName(left.recipient);
  const rightName = billableCustomerName(right.recipient);
  return (
    leftName.localeCompare(rightName, 'de') ||
    left.recipient.id.localeCompare(right.recipient.id) ||
    left.site.name.localeCompare(right.site.name, 'de') ||
    left.site.id.localeCompare(right.site.id)
  );
}

function byGroup(
  deliveries: readonly StoredDelivery[],
): Map<string, StoredDelivery[]> {
  const groups = new Map<string, StoredDelivery[]>();
  for (const delivery of deliveries) {
    const key = keyOf(delivery.recipient_customer_id, delivery.site_id);
    const group = groups.get(key);
    if (group) group.push(delivery);
    else groups.set(key, [delivery]);
  }
  return groups;
}

/** Every group of the month, with the full customer row, because the fingerprint covers it. */
async function loadGroups(
  db: Prisma.TransactionClient,
  { tenantId, legalEntityId, month }: CollectiveOverviewScope,
  sites: readonly CollectiveSite[],
): Promise<OverviewGroup[]> {
  const counts = await db.salesDelivery.groupBy({
    by: ['recipient_customer_id', 'site_id'],
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
      legal_entity_id: legalEntityId,
      delivery_date: monthRange(month),
      sales_order: { status: SalesOrderStatus.DELIVERED },
    },
    _count: { _all: true },
    orderBy: [{ recipient_customer_id: 'asc' }, { site_id: 'asc' }],
  });
  const recipientIds = new Set(counts.map((row) => row.recipient_customer_id));
  const recipients = await db.customer.findMany({
    where: { tenant_id: tenantId, id: { in: [...recipientIds] } },
    orderBy: { id: 'asc' },
  });
  const recipientById = new Map(recipients.map((row) => [row.id, row]));
  const siteById = new Map(sites.map((row) => [row.id, row]));
  return counts
    .flatMap((row) => {
      const recipient = recipientById.get(row.recipient_customer_id);
      const site = siteById.get(row.site_id);
      return recipient && site
        ? [{ recipient, site, deliveryCount: row._count._all }]
        : [];
    })
    .sort(byRecipientAndSite);
}

/** In the order in which the preview and the issue read them, or the fingerprints differ. */
async function loadDeliveries(
  db: Prisma.TransactionClient,
  { tenantId, legalEntityId, month }: CollectiveOverviewScope,
  groups: readonly OverviewGroup[],
): Promise<StoredDelivery[]> {
  if (groups.length === 0) return [];
  return db.salesDelivery.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: [...new Set(groups.map(({ site }) => site.id))] },
      legal_entity_id: legalEntityId,
      delivery_date: monthRange(month),
      sales_order: { status: SalesOrderStatus.DELIVERED },
      OR: groups.map(({ recipient, site }) => ({
        recipient_customer_id: recipient.id,
        site_id: site.id,
      })),
    },
    orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
    select: DELIVERY_SELECT,
  });
}

/** One page of everything a company can bill for the month. The number of queries does not depend on the rows. */
export async function loadCollectiveOverview(
  db: Prisma.TransactionClient,
  scope: CollectiveOverviewScope,
): Promise<CollectiveOverviewPage> {
  const { tenantId, authorizedSiteIds, legalEntityId, month } = scope;
  const sites = await db.site.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: authorizedSiteIds },
      legal_entity_id: legalEntityId,
    },
    select: SITE_SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (sites.length === 0) {
    throw new NotFoundException('Legal entity not found');
  }
  const all = await loadGroups(db, scope, sites);
  const { page, pageCount, groups } = pageAt(
    pagesOf(all, MAX_PAGE_GROUPS),
    scope.page,
  );
  const deliveries = byGroup(await loadDeliveries(db, scope, groups));
  return {
    page,
    pageCount,
    groupCount: all.length,
    sources: groups.map(({ recipient, site }) =>
      toCollectiveSource(
        {
          tenantId,
          siteId: site.id,
          recipientCustomerId: recipient.id,
          month,
        },
        site,
        recipient,
        deliveries.get(keyOf(recipient.id, site.id)) ?? [],
      ),
    ),
  };
}
