import type { PrismaService } from '../../prisma/prisma.service.js';
import { findErasedCustomerIds } from '../../audit/audit-erased-customers.js';
import { customerDisplayName } from '../../sales/counter-parts/counter-parts.helpers.js';
import type { CustomerFieldChanges } from '../customer-field-changes.js';

const PAYER = 'default_bill_to_customer_id';

/**
 * AUT-4447: the history keeps the default bill-to customer as an id; people read a name. A change naming a payer who
 * is erased or gone keeps no values, so only the field name shows.
 */
export async function withPayerNames(
  prisma: Pick<PrismaService, 'auditLog' | 'customer'>,
  tenantId: string,
  changes: Array<CustomerFieldChanges | undefined>,
): Promise<Array<CustomerFieldChanges | undefined>> {
  const ids = changes
    .flatMap((change) => [change?.[PAYER]?.from, change?.[PAYER]?.to])
    .filter((id): id is string => typeof id === 'string');
  if (ids.length === 0) return changes;

  const erased = await findErasedCustomerIds(prisma, tenantId, ids);
  const payers = await prisma.customer.findMany({
    where: { tenant_id: tenantId, id: { in: [...new Set(ids)] } },
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  });
  const names = new Map(
    payers
      .filter((payer) => !erased.has(payer.id))
      .map((payer) => [payer.id, customerDisplayName(payer)]),
  );
  const nameOf = (id: unknown) =>
    typeof id === 'string' ? names.get(id) : null;

  return changes.map((change) => {
    if (!change?.[PAYER]) return change;
    const { [PAYER]: payer, ...rest } = change;
    const from = nameOf(payer.from);
    const to = nameOf(payer.to);
    if (from === undefined || to === undefined) return rest;
    return { ...rest, [PAYER]: { from, to } };
  });
}
