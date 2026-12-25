import { UnprocessableEntityException } from '@nestjs/common';
import {
  FiscalReceiptState,
  FiscalRegisterEnv,
  InvoiceStatus,
  PaymentStatus,
  type Prisma,
} from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { SETTLEABLE_INVOICE_STATUSES } from './settlement.constants.js';
import type { FiskalyAccountRef } from '../common/fiskaly/fiskaly-credentials.js';
import type { FiskalySignAtProviderResult } from './fiskaly-sign-at.types.js';

/** Whose fiskaly account a register signs with. */
export function fiskalyAccount(register: {
  tenant_id: string;
  credentials_secret_ref: string | null;
}): FiskalyAccountRef {
  return {
    tenantId: register.tenant_id,
    secretRef: register.credentials_secret_ref,
  };
}

export function isProviderTransportFailure(
  result: FiskalySignAtProviderResult,
): boolean {
  return result.kind === 'transport';
}

export function isProviderHttpSuccess(
  result: FiskalySignAtProviderResult,
): result is Extract<FiskalySignAtProviderResult, { kind: 'http' }> & {
  status: 200;
  body: Record<string, unknown>;
} {
  return result.kind === 'http' && result.status === 200 && result.body != null;
}

export function isDefiniteProviderRejection(
  result: FiskalySignAtProviderResult,
): boolean {
  return result.kind === 'http' && result.status === 400;
}

export function isProviderRateLimited(
  result: FiskalySignAtProviderResult,
): boolean {
  return result.kind === 'http' && result.status === 429;
}

export function assertProductiveReceiptEnv(
  registerEnv: FiscalRegisterEnv,
  response: Record<string, unknown>,
): void {
  const responseEnv = response._env;
  const expected = registerEnv === FiscalRegisterEnv.LIVE ? 'LIVE' : 'TEST';
  if (responseEnv !== expected) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_RECEIPT_ENV_MISMATCH',
      message: `Provider receipt _env ${String(responseEnv)} does not match register env ${expected}.`,
    });
  }
}

export function providerErrorCode(
  result: FiskalySignAtProviderResult,
): string | null {
  if (result.kind !== 'http' || !result.body) return null;
  const code = result.body.code;
  return typeof code === 'string' ? code : null;
}

export async function markFiscalReceiptSignedAndPaid(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    invoiceId: string;
    paymentId: string;
    fiscalReceiptId: string;
    response: Record<string, unknown>;
    providerHttpStatus: number;
    providerRequestId?: string;
    providerErrorCode?: string | null;
  },
): Promise<void> {
  await tx.fiscalReceipt.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.fiscalReceiptId,
      },
    },
    data: {
      state: FiscalReceiptState.SIGNED,
      response_body: params.response as Prisma.InputJsonValue,
      provider_http_status: params.providerHttpStatus,
      provider_request_id: params.providerRequestId ?? null,
      provider_error_code: params.providerErrorCode ?? null,
    },
    include: {
      payment: { select: { site_id: true } },
    },
  });

  await tx.payment.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.paymentId,
      },
    },
    data: { status: PaymentStatus.SETTLED },
  });

  // A part payment leaves the invoice open until the rest is collected.
  const invoice = await tx.invoice.findFirstOrThrow({
    where: { id: params.invoiceId, tenant_id: params.tenantId },
    select: invoiceBalanceSelect(params.tenantId),
  });
  if (computeInvoiceBalance(invoice).outstanding.gt(0)) return;

  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: params.invoiceId,
    tenantId: params.tenantId,
    from: { in: [...SETTLEABLE_INVOICE_STATUSES] },
    to: InvoiceStatus.PAID,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}

export async function markFiscalReceiptRejected(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    paymentId: string;
    fiscalReceiptId: string;
    response: Record<string, unknown> | null;
    providerHttpStatus: number;
    providerRequestId?: string;
    providerErrorCode?: string | null;
    touchPayment?: boolean;
  },
): Promise<void> {
  await tx.fiscalReceipt.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.fiscalReceiptId,
      },
    },
    data: {
      state: FiscalReceiptState.REJECTED,
      response_body: params.response as Prisma.InputJsonValue,
      provider_http_status: params.providerHttpStatus,
      provider_request_id: params.providerRequestId ?? null,
      provider_error_code: params.providerErrorCode ?? null,
    },
  });
  if (params.touchPayment !== false) {
    await tx.payment.update({
      where: {
        tenant_id_id: {
          tenant_id: params.tenantId,
          id: params.paymentId,
        },
      },
      data: { status: PaymentStatus.REJECTED },
    });
  }
}

export async function markFiscalReceiptUnknown(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    paymentId: string;
    fiscalReceiptId: string;
    touchPayment?: boolean;
  },
): Promise<void> {
  await tx.fiscalReceipt.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.fiscalReceiptId,
      },
    },
    data: { state: FiscalReceiptState.UNKNOWN },
  });
  if (params.touchPayment !== false) {
    await tx.payment.update({
      where: {
        tenant_id_id: {
          tenant_id: params.tenantId,
          id: params.paymentId,
        },
      },
      data: { status: PaymentStatus.UNKNOWN },
    });
  }
}

const OPEN_RECEIPT_STATES = [
  FiscalReceiptState.PENDING,
  FiscalReceiptState.UNKNOWN,
];

/** Matches a payment whose signing or Storno has not been answered by the provider yet. */
export function openFiscalReceiptWhere(tenantId: string) {
  return {
    fiscal_receipts: {
      some: { tenant_id: tenantId, state: { in: OPEN_RECEIPT_STATES } },
    },
  } satisfies Prisma.PaymentWhereInput;
}

/** No further payment may be booked on the invoice until this is reconciled. */
export async function hasUnfinishedPayment(
  db: Pick<Prisma.TransactionClient, 'payment'>,
  tenantId: string,
  invoiceId: string,
): Promise<boolean> {
  const unfinished = await db.payment.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      OR: [
        { status: { in: [PaymentStatus.PENDING, PaymentStatus.UNKNOWN] } },
        openFiscalReceiptWhere(tenantId),
      ],
    },
    select: { id: true },
  });
  return unfinished !== null && unfinished !== undefined;
}

export async function markCancellationSignedAndReverse(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    invoiceId: string;
    paymentId: string;
    fiscalReceiptId: string;
    response: Record<string, unknown>;
    providerHttpStatus: number;
    providerRequestId?: string;
  },
): Promise<void> {
  await tx.fiscalReceipt.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.fiscalReceiptId,
      },
    },
    data: {
      state: FiscalReceiptState.SIGNED,
      response_body: params.response as Prisma.InputJsonValue,
      provider_http_status: params.providerHttpStatus,
      provider_request_id: params.providerRequestId ?? null,
    },
  });
  await tx.payment.update({
    where: {
      tenant_id_id: {
        tenant_id: params.tenantId,
        id: params.paymentId,
      },
    },
    data: { status: PaymentStatus.REVERSED },
  });
  // A partly paid invoice was never PAID: nothing to reopen.
  const { status } = await tx.invoice.findFirstOrThrow({
    where: { id: params.invoiceId, tenant_id: params.tenantId },
    select: { status: true },
  });
  if ((SETTLEABLE_INVOICE_STATUSES as readonly string[]).includes(status))
    return;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: params.invoiceId,
    tenantId: params.tenantId,
    from: InvoiceStatus.PAID,
    to: InvoiceStatus.ISSUED,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}
