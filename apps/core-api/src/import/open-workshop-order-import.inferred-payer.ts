import type { PrismaService } from '../prisma/prisma.service.js';
import { toPartyInterval } from '../vehicle/vehicle-party.writer.js';
import {
  PAYER_PARTY_ROLES,
  pickStoredPayer,
  type PayerCustomer,
} from '../workshop/workshop-order-payer.js';
import { customerDisplayName } from './customer-import.email-match.js';
import type { ImportRowIssue } from './import.types.js';
import { chunked } from './open-workshop-order-import.parents.js';
import { OPEN_ORDER_ISSUES } from './open-workshop-order-import.types.js';

/** What the payer rule reads for the vehicles and customers of an order file. */
export type StoredPayers = {
  parties: Map<string, ReturnType<typeof toPartyInterval>[]>;
  names: Map<string, string>;
};

export async function loadStoredPayers(
  prisma: PrismaService,
  tenantId: string,
  vehicleIds: string[],
  customers: PayerCustomer[],
): Promise<StoredPayers> {
  const parties: StoredPayers['parties'] = new Map();
  const payerIds = customers.flatMap(
    (customer) => customer.default_bill_to_customer_id ?? [],
  );
  for (const ids of chunked(vehicleIds)) {
    const rows = await prisma.vehicleParty.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: ids },
        role: { in: PAYER_PARTY_ROLES },
      },
    });
    for (const row of rows) {
      const list = parties.get(row.vehicle_id) ?? [];
      list.push(toPartyInterval(row));
      parties.set(row.vehicle_id, list);
      payerIds.push(row.customer_id);
    }
  }
  const names: StoredPayers['names'] = new Map();
  for (const ids of chunked(payerIds)) {
    const payers = await prisma.customer.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        type: true,
        company_name: true,
        first_name: true,
        last_name: true,
      },
    });
    payers.forEach((payer) => names.set(payer.id, customerDisplayName(payer)));
  }
  return { parties, names };
}

/**
 * A file that names no payer gets the one stored in ACP (AUT-4623). The lines file must name the same payer, so the
 * preview of the order file says who that is, while the file can still name another one.
 */
export function inferredPayerWarnings(
  stored: StoredPayers,
  vehicleId: string,
  customer: PayerCustomer,
): ImportRowIssue[] {
  const { billToCustomerId } = pickStoredPayer(
    stored.parties.get(vehicleId) ?? [],
    customer,
  );
  if (!billToCustomerId) return [];
  const payerName = stored.names.get(billToCustomerId) ?? '';
  return [
    {
      code: OPEN_ORDER_ISSUES.PAYER_INFERRED,
      message: `No bill_to_external_id; ACP takes ${payerName} as payer`,
      field: 'bill_to_external_id',
      params: { payerName },
    },
  ];
}
