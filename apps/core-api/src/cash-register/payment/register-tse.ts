import { Prisma } from '@prisma/client';
import {
  TseProviderError,
  type TseAmounts,
  type TseRegisterRef,
  type TseTransaction,
} from '../germany/german-tse.types.js';
import type { StoredTseTransaction } from './receipt-snapshot.js';

type RegisterRow = {
  tenant_id: string;
  secret_ref: string | null;
  env: 'TEST' | 'LIVE';
  provider_unit_id: string | null;
  provider_register_id: string | null;
};

export function tseRef(register: RegisterRow): TseRegisterRef {
  return {
    tenantId: register.tenant_id,
    secretRef: register.secret_ref,
    env: register.env,
    tssId: register.provider_unit_id ?? '',
    clientId: register.provider_register_id ?? '',
  };
}

/** VAT key of the export to the VAT field of the TSE; everything else is 0 % (spec, business cases). */
const VAT_FIELD: Record<number, TseAmounts['perVatRate'][number]['vatRate']> = {
  1: 'NORMAL',
  2: 'REDUCED_1',
};

/**
 * A payment has no VAT: the whole amount goes into the 0 % field. Only an expense carries the rate
 * of its voucher; without lines everything is 0 %.
 */
export function tseAmounts(
  tenders: { kind: 'CASH' | 'CARD'; amount: Prisma.Decimal }[],
  lines: { vat_key: number; amount: Prisma.Decimal }[] = [],
): TseAmounts {
  const sum = (rows: { amount: Prisma.Decimal }[]) =>
    rows.reduce((total, row) => total.plus(row.amount), new Prisma.Decimal(0));
  const fields = lines.length
    ? [...new Set(lines.map((line) => VAT_FIELD[line.vat_key] ?? 'NULL'))]
    : (['NULL'] as const);
  return {
    perVatRate: fields.map((vatRate) => ({
      vatRate,
      amount: sum(
        lines.length
          ? lines.filter(
              (line) => (VAT_FIELD[line.vat_key] ?? 'NULL') === vatRate,
            )
          : tenders,
      ).toFixed(2),
    })),
    perPaymentType: tenders.map((tender) => ({
      paymentType: tender.kind === 'CASH' ? 'CASH' : 'NON_CASH',
      amount: tender.amount.toFixed(2),
    })),
  };
}

export function storedTransaction(tx: TseTransaction): StoredTseTransaction {
  return {
    id: tx.id,
    state: tx.state,
    number: tx.number,
    startedAt: tx.startedAt.toISOString(),
    endedAt: tx.endedAt?.toISOString() ?? null,
    clientSerialNumber: tx.clientSerialNumber,
    tssSerialNumber: tx.tssSerialNumber,
    signature: { value: tx.signature.value, counter: tx.signature.counter },
    qrCodeData: tx.qrCodeData,
  };
}

/** Text kept on the movement; provider errors carry no secrets (see the adapter). */
export function failureText(error: unknown): string {
  if (error instanceof TseProviderError) {
    return [error.message, error.providerCode].filter(Boolean).join(' ');
  }
  return 'TSE step failed';
}
