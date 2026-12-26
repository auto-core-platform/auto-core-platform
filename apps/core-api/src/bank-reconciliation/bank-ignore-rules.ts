import { UnprocessableEntityException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  BankTransactionStatus,
  type BankTransaction,
  type Prisma,
} from '@prisma/client';
import { BANK_IGNORE_EVENT } from './bank-ignore-info.js';

export const BANK_IGNORE_RULE_NO_IBAN = 'BANK_IGNORE_RULE_NO_IBAN';

/** AUT-2925: "always treat like this" for the IBAN of an ignored transfer, per direction. */
export async function saveIgnoreRule(
  tx: Prisma.TransactionClient,
  transfer: BankTransaction,
  reason: string,
  userId: string,
) {
  const fingerprint = transfer.remitter_iban_fingerprint;
  if (!fingerprint) {
    throw new UnprocessableEntityException({
      code: BANK_IGNORE_RULE_NO_IBAN,
      message: 'This transfer has no IBAN, so no rule can be saved.',
    });
  }
  const values = {
    reason,
    iban_last4: transfer.remitter_iban_last4,
    counterparty_name: transfer.remitter_name,
    created_by_user_id: userId,
  };
  await tx.bankIgnoreRule.upsert({
    where: {
      tenant_id_legal_entity_id_iban_fingerprint_is_credit: {
        tenant_id: transfer.tenant_id,
        legal_entity_id: transfer.legal_entity_id,
        iban_fingerprint: fingerprint,
        is_credit: transfer.is_credit,
      },
    },
    create: {
      tenant_id: transfer.tenant_id,
      legal_entity_id: transfer.legal_entity_id,
      iban_fingerprint: fingerprint,
      is_credit: transfer.is_credit,
      ...values,
    },
    update: values,
  });
}

type ImportedRow = {
  id?: string;
  status?: BankTransactionStatus;
  is_credit: boolean;
  is_return_debit?: boolean;
  remitter_iban_fingerprint?: string | null;
};

/**
 * Ignores the freshly imported rows a rule matches and returns the audit events that show the reason. A return
 * debit is never ignored by a rule: it takes money back from an invoice.
 */
export async function applyIgnoreRules<Row extends ImportedRow>(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; legalEntityId: string; userId?: string },
  rows: Row[],
): Promise<{ rows: Row[]; audits: Prisma.AuditLogCreateManyInput[] }> {
  const fingerprints = rows.flatMap((row) =>
    row.remitter_iban_fingerprint && !row.is_return_debit
      ? [row.remitter_iban_fingerprint]
      : [],
  );
  if (!fingerprints.length) return { rows, audits: [] };
  const rules = await tx.bankIgnoreRule.findMany({
    where: {
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      iban_fingerprint: { in: [...new Set(fingerprints)] },
    },
  });
  const byKey = new Map(
    rules.map((rule) => [`${rule.iban_fingerprint}:${rule.is_credit}`, rule]),
  );
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const next = rows.map((row) => {
    const rule = row.is_return_debit
      ? undefined
      : byKey.get(`${row.remitter_iban_fingerprint}:${row.is_credit}`);
    if (!rule) return row;
    const id = row.id ?? crypto.randomUUID();
    audits.push({
      tenant_id: scope.tenantId,
      entity_type: 'BankTransaction',
      entity_id: id,
      action: AuditLogAction.UPDATE,
      actor_user_id: scope.userId ?? null,
      actor_type: AuditActorType.SYSTEM,
      after: {
        event: BANK_IGNORE_EVENT,
        reason: rule.reason,
        ruleId: rule.id,
        status: BankTransactionStatus.IGNORED,
      },
    });
    return { ...row, id, status: BankTransactionStatus.IGNORED };
  });
  return { rows: next, audits };
}
