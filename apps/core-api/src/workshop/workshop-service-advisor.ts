import { EmployeeRole, type Prisma } from '@prisma/client';
import { assertActiveEmployee } from '../employee/responsible-employee.js';
import { resolveActiveEmployeeIdForAuthUser } from '../employee/resolve-active-employee-for-auth-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';

type EmployeeDb = Pick<PrismaService, 'employee'>;
type AuthUser = ReturnType<TenantContextService['getAuthenticatedUser']>;

/** 422 unless the person may become the service adviser of an order (AUT-4906). */
export function assertServiceAdvisor(
  db: Pick<Prisma.TransactionClient, 'employee'>,
  tenantId: string,
  employeeId: string,
): Promise<void> {
  return assertActiveEmployee(db, tenantId, employeeId, {
    code: 'WORKSHOP_ORDER_SERVICE_ADVISOR_INVALID',
    message: 'Choose an active employee as service advisor.',
  });
}

/** The caller's employee when it is a service adviser: receiving a car makes only them the adviser. */
export function receivingAdvisorId(
  prisma: EmployeeDb,
  authUser: AuthUser,
  tenantId: string,
): Promise<string | null> {
  return resolveActiveEmployeeIdForAuthUser(prisma, authUser, tenantId, {
    role: EmployeeRole.SERVICE_ADVISOR,
  });
}

/** Who a created order starts with, and who fills an appointment this request takes over. */
export async function resolveCreateAdvisors(
  services: { prisma: EmployeeDb; tenantContext: TenantContextService },
  tenantId: string,
  isScheduled: boolean,
): Promise<{
  serviceAdvisorId: string | null;
  receivingAdvisorId: string | null;
}> {
  const authUser = services.tenantContext.getAuthenticatedUser();
  return {
    serviceAdvisorId: await resolveActiveEmployeeIdForAuthUser(
      services.prisma,
      authUser,
      tenantId,
    ),
    receivingAdvisorId: isScheduled
      ? null
      : await receivingAdvisorId(services.prisma, authUser, tenantId),
  };
}

/** The name for the job card and the estimate; null unless the company prints it and the advisor still works there. */
export function printedServiceAdvisorName(
  legalEntity: { print_service_advisor: boolean } | null | undefined,
  advisor: { name: string; is_active: boolean } | null | undefined,
): string | null {
  if (!legalEntity?.print_service_advisor || !advisor?.is_active) return null;
  return advisor.name;
}

/**
 * Sets the adviser of an order that has none. A person chosen before always stays. `extraData` is written in the same
 * statement, so only together with the adviser.
 */
export async function fillEmptyServiceAdvisor(
  tx: Prisma.TransactionClient,
  order: { tenantId: string; siteId: string; orderId: string },
  advisorId: string | null | undefined,
  extraData: Prisma.WorkshopOrderUncheckedUpdateManyInput = {},
): Promise<void> {
  if (!advisorId) return;
  await tx.workshopOrder.updateMany({
    where: {
      id: order.orderId,
      tenant_id: order.tenantId,
      site_id: order.siteId,
      service_advisor_id: null,
    },
    data: { ...extraData, service_advisor_id: advisorId },
  });
}
