import { buildExportDocumentDateFilter } from '../accounting-export-period.js';
import type { NotExportedItem } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

/** AUT-2925: money received without an invoice; the booking file does not carry it. */
export async function loadCustomerCreditItems({
  prisma,
  tenantId,
  legalEntityId,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const advances = await prisma.customerAdvance.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      reversed_at: null,
      received_on: buildExportDocumentDateFilter(dateFrom, dateTo),
    },
    select: {
      id: true,
      site_id: true,
      amount: true,
      received_on: true,
      reference_text: true,
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
    orderBy: [{ received_on: 'asc' }, { id: 'asc' }],
  });
  return advances.map(({ customer, ...advance }) => ({
    id: advance.id,
    kind: 'CUSTOMER_CREDIT',
    date: advance.received_on.toISOString().slice(0, 10),
    siteId: advance.site_id,
    reference: advance.reference_text ?? advance.id,
    party:
      customer.company_name ??
      [customer.first_name, customer.last_name].filter(Boolean).join(' '),
    quantity: null,
    amount: advance.amount.toFixed(2),
    discount: null,
    href: '/finance/receivables',
  }));
}
