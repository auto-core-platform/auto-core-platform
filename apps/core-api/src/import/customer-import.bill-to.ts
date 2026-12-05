import { BadRequestException, Logger } from '@nestjs/common';
import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import { assertValidDefaultBillTo } from '../customer/customer-bill-to.helpers.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { ImportJobOptions } from './import.types.js';

type BillToContext = {
  tenantId: string;
  sourceSystem: string;
  jobId: string;
  actorUserId: string;
  audit: ImportAuditWriter;
};

async function findMappedCustomerId(
  tx: Prisma.TransactionClient,
  ctx: BillToContext,
  externalId: string,
): Promise<string | null> {
  const mapping = await tx.externalIdMapping.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      entity_type: ImportEntityType.CUSTOMER,
      source_system: ctx.sourceSystem,
      external_id: externalId,
    },
    select: { entity_id: true },
  });
  return mapping?.entity_id ?? null;
}

const logger = new Logger('CustomerImportBillTo');

/**
 * Links a customer to its payer. A link that breaks the bill-to rules (chain, self) is skipped and logged instead of
 * failing the job: the dry run already warned about the cases it can see in the file.
 */
async function setDefaultBillTo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  payerId: string,
): Promise<boolean> {
  try {
    await assertValidDefaultBillTo(tx, tenantId, customerId, payerId);
  } catch (error) {
    if (error instanceof BadRequestException) {
      logger.warn(`bill-to link skipped for customer ${customerId}`);
      return false;
    }
    throw error;
  }
  await tx.customer.updateMany({
    where: { id: customerId, tenant_id: tenantId },
    data: { default_bill_to_customer_id: payerId },
  });
  return true;
}

/**
 * Second pass for one row: links the customer to its bill-to once the payer is mapped. A payer that a later row
 * creates is linked by {@link linkDeferredBillToDependents} when that row is applied.
 */
export async function applyRowBillTo(
  tx: Prisma.TransactionClient,
  ctx: BillToContext,
  customerId: string,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Promise<void> {
  const billToExternalId = payload.bill_to_external_id;
  if (typeof billToExternalId !== 'string') {
    return;
  }
  const payerId = await findMappedCustomerId(tx, ctx, billToExternalId);
  if (!payerId) {
    return;
  }
  if (options.fill_empty_only) {
    const current = await tx.customer.findFirst({
      where: { id: customerId, tenant_id: ctx.tenantId },
      select: { default_bill_to_customer_id: true },
    });
    if (current?.default_bill_to_customer_id) {
      return;
    }
  }
  await setDefaultBillTo(tx, ctx.tenantId, customerId, payerId);
}

/**
 * Links customers of this job that were applied before their payer existed. Only rows applied as CREATE or UPDATE
 * count (a SKIP row was told to leave the customer alone), fill-empty-only keeps an existing bill-to, and every link
 * is audited.
 */
export async function linkDeferredBillToDependents(
  tx: Prisma.TransactionClient,
  ctx: BillToContext,
  payerId: string,
  payerExternalId: string,
  options: ImportJobOptions,
): Promise<void> {
  const dependents = await tx.importJobRow.findMany({
    where: {
      tenant_id: ctx.tenantId,
      import_job_id: ctx.jobId,
      action: { in: [ImportRowAction.CREATE, ImportRowAction.UPDATE] },
      entity_id: { not: null },
      normalized_json: {
        path: ['bill_to_external_id'],
        equals: payerExternalId,
      },
    },
    select: { entity_id: true },
  });
  for (const dependent of dependents) {
    if (dependent.entity_id && dependent.entity_id !== payerId) {
      await linkDependent(tx, ctx, dependent.entity_id, payerId, options);
    }
  }
}

async function linkDependent(
  tx: Prisma.TransactionClient,
  ctx: BillToContext,
  customerId: string,
  payerId: string,
  options: ImportJobOptions,
): Promise<void> {
  const current = await tx.customer.findFirst({
    where: { id: customerId, tenant_id: ctx.tenantId },
    select: { default_bill_to_customer_id: true },
  });
  if (
    !current ||
    (options.fill_empty_only && current.default_bill_to_customer_id)
  ) {
    return;
  }
  if (!(await setDefaultBillTo(tx, ctx.tenantId, customerId, payerId))) {
    return;
  }
  await ctx.audit.writeEntityAudit(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.jobId,
    'Customer',
    customerId,
    AuditLogAction.UPDATE,
    { default_bill_to_customer_id: current.default_bill_to_customer_id },
    { default_bill_to_customer_id: payerId },
  );
}

/** Both directions of the second pass for a row that was just written. */
export async function applyBillToLinks(
  tx: Prisma.TransactionClient,
  ctx: BillToContext,
  customerId: string,
  externalId: string,
  payload: Record<string, unknown>,
  options: ImportJobOptions,
): Promise<void> {
  await applyRowBillTo(tx, ctx, customerId, payload, options);
  if (payload.has_deferred_bill_to_dependents === true) {
    await linkDeferredBillToDependents(
      tx,
      ctx,
      customerId,
      externalId,
      options,
    );
  }
}
