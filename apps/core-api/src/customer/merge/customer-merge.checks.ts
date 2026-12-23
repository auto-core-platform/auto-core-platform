import {
  BadRequestException,
  ConflictException,
  type HttpException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { findErasedCustomerIds } from '../../audit/audit-erased-customers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export const CUSTOMER_MERGE_SAME_CODE = 'CUSTOMER_MERGE_SAME';
export const CUSTOMER_MERGE_ERASED_CODE = 'CUSTOMER_MERGE_ERASED';
export const CUSTOMER_MERGE_INVOICE_CONFLICT_CODE =
  'CUSTOMER_MERGE_INVOICE_CONFLICT';
export const CUSTOMER_MERGE_OPEN_SIGNATURE_CODE =
  'CUSTOMER_MERGE_OPEN_SIGNATURE';
export const CUSTOMER_MERGE_CHANGED_CODE = 'CUSTOMER_MERGE_CHANGED';

export function mergeSameCustomer(): HttpException {
  return new BadRequestException({
    code: CUSTOMER_MERGE_SAME_CODE,
    message: 'A customer cannot be merged with itself.',
  });
}

export function mergeCustomerChanged(): HttpException {
  return new ConflictException({
    code: CUSTOMER_MERGE_CHANGED_CODE,
    message: 'A customer was changed during the merge. Try again.',
  });
}

const REFUSALS: Record<string, string> = {
  [CUSTOMER_MERGE_ERASED_CODE]: 'An erased customer cannot be merged.',
  [CUSTOMER_MERGE_INVOICE_CONFLICT_CODE]:
    'Both customers are invoiced for the same order and cost bearer.',
  [CUSTOMER_MERGE_OPEN_SIGNATURE_CODE]:
    'Both customers have an open privacy signature request. Cancel one first.',
};

export function mergeRefused(code: string): HttpException {
  return new ConflictException({ code, message: REFUSALS[code] });
}

type Client = PrismaService | Prisma.TransactionClient;
type Ids = { tenantId: string; sourceId: string; targetId: string };

/** One invoice per (order, cost bearer, payer): two of them cannot end up on one payer. */
async function hasInvoiceConflict(
  client: Client,
  { tenantId, sourceId, targetId }: Ids,
): Promise<boolean> {
  const invoices = await client.invoice.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: { in: [sourceId, targetId] },
      workshop_order_id: { not: null },
    },
    select: { customer_id: true, workshop_order_id: true, cost_bearer: true },
  });
  const group = (row: (typeof invoices)[number]) =>
    `${row.workshop_order_id}|${row.cost_bearer}`;
  const target = new Set(
    invoices.filter((row) => row.customer_id === targetId).map(group),
  );
  return invoices.some(
    (row) => row.customer_id === sourceId && target.has(group(row)),
  );
}

async function hasOpenSignatureConflict(
  client: Client,
  { tenantId, sourceId, targetId }: Ids,
): Promise<boolean> {
  const open = await client.signatureRequest.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: { in: [sourceId, targetId] },
      kind: 'CUSTOMER_PRIVACY_DECLARATION',
      status: { in: ['PREPARING', 'SENT', 'PARTIALLY_SIGNED'] },
    },
    select: { customer_id: true, legal_entity_id: true },
  });
  const target = new Set(
    open
      .filter((row) => row.customer_id === targetId)
      .map((row) => row.legal_entity_id),
  );
  return open.some(
    (row) => row.customer_id === sourceId && target.has(row.legal_entity_id),
  );
}

/** The code that refuses this pair, or null. */
export async function findMergeBlocker(
  client: Client,
  ids: Ids,
): Promise<string | null> {
  const erased = await findErasedCustomerIds(client, ids.tenantId, [
    ids.sourceId,
    ids.targetId,
  ]);
  if (erased.size > 0) return CUSTOMER_MERGE_ERASED_CODE;
  if (await hasInvoiceConflict(client, ids)) {
    return CUSTOMER_MERGE_INVOICE_CONFLICT_CODE;
  }
  if (await hasOpenSignatureConflict(client, ids)) {
    return CUSTOMER_MERGE_OPEN_SIGNATURE_CODE;
  }
  return null;
}
