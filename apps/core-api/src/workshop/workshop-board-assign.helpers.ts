import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { WORKSHOP_BOARD_ERROR_CODES } from './workshop-board-handover.helpers.js';

/**
 * Site scope of a mechanic (AUT-1858). Employee has no site field; the work schedule is the
 * only site link. A mechanic belongs to a site when a schedule names it or a schedule has no
 * site (all sites), and a mechanic without any schedule is not restricted.
 */
export function mechanicSiteScope(siteId: string): Prisma.EmployeeWhereInput {
  return {
    OR: [
      { workSchedules: { none: {} } },
      {
        workSchedules: {
          some: { OR: [{ site_id: siteId }, { site_id: null }] },
        },
      },
    ],
  };
}

export interface AssignableBoardResources {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  mechanicId?: string | null;
  bayId?: string | null;
}

async function assertAssignableMechanic(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  mechanicId: string,
): Promise<void> {
  const mechanic = await tx.employee.findFirst({
    where: { id: mechanicId, tenant_id: tenantId },
    select: { id: true, role: true, is_active: true },
  });

  if (!mechanic) {
    throw new NotFoundException(`Employee ${mechanicId} not found`);
  }

  if (mechanic.role !== 'MECHANIC') {
    throw new UnprocessableEntityException(
      `Employee ${mechanicId} is not a MECHANIC (role: ${mechanic.role})`,
    );
  }

  if (!mechanic.is_active) {
    throw new NotFoundException(`Employee ${mechanicId} is inactive`);
  }

  const atSite = await tx.employee.count({
    where: {
      id: mechanicId,
      tenant_id: tenantId,
      ...mechanicSiteScope(siteId),
    },
  });
  if (atSite === 0) {
    throw new UnprocessableEntityException({
      code: WORKSHOP_BOARD_ERROR_CODES.MECHANIC_NOT_AT_SITE,
      message: `Employee ${mechanicId} does not work at this site`,
    });
  }
}

async function assertAssignableBay(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  bayId: string,
): Promise<void> {
  const bay = await tx.bay.findFirst({
    where: { id: bayId, tenant_id: tenantId, site_id: siteId },
    select: { id: true, is_active: true },
  });

  if (!bay) {
    throw new NotFoundException(`Bay ${bayId} not found`);
  }

  if (!bay.is_active) {
    throw new NotFoundException(`Bay ${bayId} is inactive`);
  }
}

/**
 * Shared validation for board assign and INTAKE create. A missing, foreign or inactive
 * resource is a 404; a non-MECHANIC employee or one of another site is a 422.
 */
export async function assertAssignableBoardResources({
  tx,
  tenantId,
  siteId,
  mechanicId,
  bayId,
}: AssignableBoardResources): Promise<void> {
  if (mechanicId !== undefined && mechanicId !== null) {
    await assertAssignableMechanic(tx, tenantId, siteId, mechanicId);
  }
  if (bayId !== undefined && bayId !== null) {
    await assertAssignableBay(tx, tenantId, siteId, bayId);
  }
}
