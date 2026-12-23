import { AuditLogAction, type Prisma } from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../../common/dto/customer-block-override.dto.js';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import { assertCustomerNotBlocked } from '../../customer/customer-block.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

/**
 * A fully blocked customer takes no new sales order, like a workshop order: only an OWNER can override it with a
 * reason. An invoicing block does not stop the order. Returns the audit write of an override for the order
 * transaction (a no-op for a customer that is not blocked).
 */
export async function assertSalesOrderCustomerAllowed(
  services: {
    prisma: PrismaService;
    tenantContext: TenantContextService;
    auditService: AuditService;
  },
  tenantId: string,
  customerId: string,
  dto: CustomerBlockOverrideDto,
  auditAction: AuditLogAction = AuditLogAction.CREATE,
): Promise<
  (tx: Prisma.TransactionClient, salesOrderId: string) => Promise<void>
> {
  const customer = await services.prisma.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
    select: { id: true, block_level: true, block_reason: true },
  });
  if (!customer) return () => Promise.resolve();

  const authUser =
    customer.block_level === 'ALL' ||
    dto.overrideCustomerBlock ||
    dto.blockOverrideReason !== undefined
      ? services.tenantContext.getAuthenticatedUser()
      : undefined;
  const check = {
    customer,
    action: 'ORDERS' as const,
    override: {
      overrideCustomerBlock: dto.overrideCustomerBlock,
      blockOverrideReason: dto.blockOverrideReason,
    },
    userRole: authUser?.role,
    userId: authUser?.userId,
    targetEntityType: 'SalesOrder',
    auditAction,
  };
  await assertCustomerNotBlocked({ ...check, targetEntityId: customer.id });

  return (tx, salesOrderId) =>
    assertCustomerNotBlocked({
      ...check,
      auditService: services.auditService,
      tx,
      targetEntityId: salesOrderId,
    });
}
