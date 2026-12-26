import { TenantMemberRole, type Prisma } from '@prisma/client';
import { loadTenantDefaultLocale } from '../../common/i18n/customer-document-language.js';
import { needsProof, type SnapshotTaxCase } from './tax-case.js';

/** Six months for an export (AT § 7 UStG), otherwise the 15th of the following month. */
function proofDueOn(taxCase: SnapshotTaxCase['code'], supplyDate: Date): Date {
  const year = supplyDate.getUTCFullYear();
  const month = supplyDate.getUTCMonth();
  return taxCase === 'EXPORT'
    ? new Date(Date.UTC(year, month + 6, supplyDate.getUTCDate()))
    : new Date(Date.UTC(year, month + 1, 15));
}

const TASK_TEXT = {
  de: 'Nachweis fehlt: steuerfreie Rechnung',
  en: 'Proof missing: tax-free invoice',
};

/** Issuing without the proof is allowed; the open proof becomes a task for accounting. */
export async function createMissingProofTask(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    invoiceId: string;
    customerId: string;
    supplyDate: Date;
    taxCase: SnapshotTaxCase;
  },
): Promise<void> {
  const { taxCase } = input;
  if (taxCase.proof_present || !needsProof(taxCase.code)) return;
  const locale = await loadTenantDefaultLocale(tx, input.tenantId);
  await tx.staffTask.create({
    data: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      invoice_id: input.invoiceId,
      customer_id: input.customerId,
      assignee_role: TenantMemberRole.ACCOUNTING,
      text: `${TASK_TEXT[locale]} (${taxCase.legal_text})`,
      due_on: proofDueOn(taxCase.code, input.supplyDate),
    },
  });
}
