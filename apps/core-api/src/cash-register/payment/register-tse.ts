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

/** A payment has no VAT: the whole amount goes into the 0 % field (spec, business cases). */
export function tseAmounts(
  tenders: { kind: 'CASH' | 'CARD'; amount: Prisma.Decimal }[],
): TseAmounts {
  const total = tenders.reduce(
    (sum, tender) => sum.plus(tender.amount),
    new Prisma.Decimal(0),
  );
  return {
    perVatRate: [{ vatRate: 'NULL', amount: total.toFixed(2) }],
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
