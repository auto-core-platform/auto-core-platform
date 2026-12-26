import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  currentScheduleSelect,
  resolveSiteToday,
  worksAtSite,
} from '../workshop/workshop-board-assign.helpers.js';
import { PLANNABLE_WHERE } from './employee-plannable.js';
import type { EmployeeSiteHandoverDto } from './dto/employee.dto.js';

export const HANDOVER_MECHANIC_NOT_AT_SITE_CODE =
  'EMPLOYEE_HANDOVER_MECHANIC_NOT_AT_SITE';
export const HANDOVER_SITES_CHANGED_CODE = 'EMPLOYEE_HANDOVER_SITES_CHANGED';

export const OPEN_ORDER_STATUSES = [
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
] as const;

type HandoverDb = Prisma.TransactionClient | PrismaService;

export function openOrdersWhere(
  tenantId: string,
  mechanicId: string,
  siteIds: string[],
) {
  return {
    tenant_id: tenantId,
    OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    mechanic_id: mechanicId,
    status: { in: [...OPEN_ORDER_STATUSES] },
  };
}

/** Active plannable employees who work at the site today: the rule of the workshop board (AUT-1858). */
async function mechanicIdsAtSite(
  db: HandoverDb,
  tenantId: string,
  siteId: string,
): Promise<string[]> {
  const today = await resolveSiteToday(db, tenantId, siteId);
  const mechanics = await db.employee.findMany({
    where: {
      tenant_id: tenantId,
      is_active: true,
      ...PLANNABLE_WHERE,
    },
    select: { id: true, workSchedules: currentScheduleSelect(today) },
  });
  return mechanics
    .filter((mechanic) => worksAtSite(mechanic.workSchedules, siteId))
    .map((mechanic) => mechanic.id);
}

function distinctSiteIds(orderSiteIds: (string | null | undefined)[]) {
  return [...new Set(orderSiteIds.filter((id): id is string => !!id))];
}

export async function listHandoverSites(
  db: HandoverDb,
  tenantId: string,
  orderSiteIds: (string | null)[],
): Promise<{ siteId: string; name: string; mechanicIds: string[] }[]> {
  const ids = distinctSiteIds(orderSiteIds);
  if (ids.length === 0) return [];
  const sites = await db.site.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
  return Promise.all(
    sites.map(async (site) => ({
      siteId: site.id,
      name: site.name,
      mechanicIds: await mechanicIdsAtSite(db, tenantId, site.id),
    })),
  );
}

async function assertMechanicAtSite(
  db: HandoverDb,
  tenantId: string,
  siteId: string,
  mechanicId: string,
): Promise<void> {
  const mechanicIds = await mechanicIdsAtSite(db, tenantId, siteId);
  if (mechanicIds.includes(mechanicId)) return;
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { name: true },
  });
  throw new UnprocessableEntityException({
    code: HANDOVER_MECHANIC_NOT_AT_SITE_CODE,
    message: `Employee ${mechanicId} does not work at this site`,
    siteName: site?.name ?? '',
  });
}

/** The mechanic for orders of one site; every site of the open orders needs an entry. */
function targetForSite(
  siteId: string | null,
  reassignTo: string | null | undefined,
  bySite: EmployeeSiteHandoverDto[] | undefined,
): string | null {
  if (!bySite) return reassignTo ?? null;
  const entry = bySite.find((row) => row.siteId === siteId);
  if (!entry) {
    throw new ConflictException({
      code: HANDOVER_SITES_CHANGED_CODE,
      message: 'The sites of the open orders have changed.',
    });
  }
  return entry.mechanicId;
}

/** Moves the open orders off an employee; returns the ids of the moved orders. */
export async function handOverOpenOrders(
  tx: Prisma.TransactionClient,
  {
    tenantId,
    employeeId,
    siteIds,
    reassignTo,
    bySite,
  }: {
    tenantId: string;
    employeeId: string;
    siteIds: string[];
    reassignTo?: string | null;
    bySite?: EmployeeSiteHandoverDto[];
  },
): Promise<string[]> {
  const where = openOrdersWhere(tenantId, employeeId, siteIds);
  const orders = await tx.workshopOrder.findMany({
    where: openOrdersWhere(tenantId, employeeId, siteIds),
    select: { id: true, site_id: true },
  });
  const orderSiteIds = [...new Set(orders.map((order) => order.site_id))];
  const moves = orderSiteIds.map((siteId) => ({
    siteId,
    mechanicId: targetForSite(siteId ?? null, reassignTo, bySite),
  }));
  for (const { siteId, mechanicId } of moves) {
    if (siteId && mechanicId) {
      await assertMechanicAtSite(tx, tenantId, siteId, mechanicId);
    }
  }
  if (!bySite) {
    await tx.workshopOrder.updateMany({
      where,
      data: { mechanic_id: reassignTo },
    });
  } else {
    for (const { siteId, mechanicId } of moves) {
      await tx.workshopOrder.updateMany({
        where: {
          id: {
            in: orders.filter((o) => o.site_id === siteId).map((o) => o.id),
          },
          tenant_id: tenantId,
          mechanic_id: employeeId,
        },
        data: { mechanic_id: mechanicId },
      });
    }
  }
  return orders.map((order) => order.id);
}

/** Undo: gives back the orders that are still open and still where the handover put them. */
export async function restoreHandedOverOrders(
  tx: Prisma.TransactionClient,
  {
    tenantId,
    employeeId,
    siteIds,
    orderIds,
    fromMechanicId,
    fromBySite,
  }: {
    tenantId: string;
    employeeId: string;
    siteIds: string[];
    orderIds: string[];
    fromMechanicId?: string | null;
    fromBySite?: EmployeeSiteHandoverDto[];
  },
): Promise<number> {
  const base = {
    id: { in: orderIds },
    tenant_id: tenantId,
    status: { in: [...OPEN_ORDER_STATUSES] },
  };
  const filters = fromBySite?.length
    ? fromBySite.map((entry) => ({
        ...base,
        site_id: entry.siteId,
        mechanic_id: entry.mechanicId,
      }))
    : [
        {
          ...base,
          OR: [{ site_id: { in: siteIds } }, { site_id: null }],
          mechanic_id: fromMechanicId ?? null,
        },
      ];
  let restored = 0;
  for (const where of filters) {
    const result = await tx.workshopOrder.updateMany({
      where,
      data: { mechanic_id: employeeId },
    });
    restored += result.count;
  }
  return restored;
}
