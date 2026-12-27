import { PaymentMethod } from '@prisma/client';
import { allocationRulesForProfile } from '../accounting-export-allocation-rules.js';
import {
  buildCustomerPaymentCandidate,
  loadPaymentEvents,
} from '../accounting-export-customer-payments.js';
import { isLeftOutOfExport } from '../accounting-export-left-out.js';
import type { NotExportedScope } from './not-exported-scope.js';

/** The payments are picked by invoice, so no booking day may fall out. */
const ANY_DAY_FROM = new Date('1970-01-01T00:00:00.000Z');
const ANY_DAY_TO = new Date('9999-12-31T00:00:00.000Z');

/** Bank payments on these invoices that no export run can ever write; the list shows them as documents. */
export async function loadLeftOutPaymentIds(
  { prisma, tenantId, legalEntityId }: NotExportedScope,
  profile: { profile_code: string | null; serializer_params: unknown } | null,
  invoiceIds: string[],
): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set();
  const rules = allocationRulesForProfile(
    profile?.profile_code ?? null,
    profile?.serializer_params,
  );
  const events = await loadPaymentEvents(
    prisma,
    tenantId,
    legalEntityId,
    ANY_DAY_FROM,
    ANY_DAY_TO,
    {
      includes: (method) => method === PaymentMethod.BANK_TRANSFER,
      invoiceIds,
    },
  );
  return new Set(
    events.flatMap((event) => {
      const candidate = buildCustomerPaymentCandidate(event, rules);
      return candidate && isLeftOutOfExport(candidate) ? [candidate.id] : [];
    }),
  );
}
