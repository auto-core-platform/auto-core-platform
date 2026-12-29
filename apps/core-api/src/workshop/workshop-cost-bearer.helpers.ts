import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import { PAID_BY_THIRD_PARTY } from '../invoices/payer/third-party-payer.js';

export const SPLIT_INVOICING_DISABLED_CODE = 'SPLIT_INVOICING_DISABLED';

/** AUT-640: a cost bearer other than CUSTOMER needs the tenant flag; flag OFF = today's behaviour. */
export async function assertSplitInvoicingAllowedFor(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bearers: Array<CostBearer | null | undefined>,
): Promise<void> {
  if (!bearers.some((bearer) => bearer && bearer !== CostBearer.CUSTOMER)) {
    return;
  }
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { split_invoicing_enabled: true },
  });
  if (settings?.split_invoicing_enabled !== true) {
    throw new ConflictException({
      code: SPLIT_INVOICING_DISABLED_CODE,
      message:
        'Split invoicing is not enabled: only the cost bearer CUSTOMER can be used.',
    });
  }
}

/** AUT-3911: what a new task takes over from "Wer zahlt?" on the order; nothing while split invoicing is off. */
export async function defaultTaskBearerFields(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bearer: CostBearer | null | undefined,
): Promise<{ cost_bearer?: CostBearer }> {
  if (!bearer || bearer === CostBearer.CUSTOMER) return {};
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { split_invoicing_enabled: true },
  });
  return settings?.split_invoicing_enabled === true
    ? { cost_bearer: bearer }
    : {};
}

/** The warranty claim linked to a task must belong to the same workshop order. */
export async function assertWarrantyClaimBelongsToOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  warrantyClaimId: string | null | undefined,
): Promise<void> {
  if (!warrantyClaimId) {
    return;
  }
  const claim = await tx.warrantyClaim.findFirst({
    where: {
      id: warrantyClaimId,
      tenant_id: tenantId,
      workshop_order_id: orderId,
    },
    select: { id: true },
  });
  if (!claim) {
    throw new NotFoundException(
      `Warranty claim ${warrantyClaimId} not found for this order`,
    );
  }
}

/** A new cost bearer drops the payer chosen for the old one, unless the request names one. */
export function taskPayerFields(dto: {
  costBearer?: CostBearer;
  payerCustomerId?: string | null;
}): { payer_customer_id?: string | null } {
  if (dto.payerCustomerId !== undefined) {
    return { payer_customer_id: dto.payerCustomerId };
  }
  return dto.costBearer === undefined ? {} : { payer_customer_id: null };
}

/** A line can be warranty or goodwill work on a task that is not, as after an approval (AUT-4582). */
async function hasPaidLine(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<boolean> {
  const line = await tx.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      cost_bearer: { in: PAID_BY_THIRD_PARTY },
    },
    select: { id: true },
  });
  return line !== null;
}

/**
 * AUT-4587: the chosen payer is a customer of the tenant, only warranty and goodwill work has one, and it
 * is fixed once a line of the task is on an issued invoice of this round.
 */
export async function assertTaskPayerChange(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
  dto: { costBearer?: CostBearer; payerCustomerId?: string | null },
): Promise<void> {
  const { payerCustomerId, costBearer } = dto;
  if (payerCustomerId === undefined && costBearer === undefined) return;
  const task = await tx.workshopTask.findFirst({
    where: { id: taskId, tenant_id: tenantId },
    select: { cost_bearer: true, payer_customer_id: true },
  });
  const next = taskPayerFields(dto).payer_customer_id;
  if (next) {
    const bearer = costBearer ?? task?.cost_bearer;
    if (
      !(bearer && PAID_BY_THIRD_PARTY.includes(bearer)) &&
      !(await hasPaidLine(tx, tenantId, taskId))
    ) {
      throw new BadRequestException(
        'Only warranty and goodwill work has a payer of its own',
      );
    }
    const customer = await tx.customer.findFirst({
      where: { id: next, tenant_id: tenantId },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('Payer customer not found');
  }
  if (next === (task?.payer_customer_id ?? null)) return;
  const issued = await tx.invoiceItem.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item: { workshop_task_id: taskId },
      invoice: {
        status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
        cost_bearer: { in: [CostBearer.WARRANTY, CostBearer.GOODWILL] },
        fully_credited_at: null,
      },
    },
    select: { id: true },
  });
  if (issued) {
    throw new ConflictException({
      code: 'WORKSHOP_TASK_PAYER_INVOICED',
      message: 'The payer cannot change: the invoice has been issued.',
    });
  }
}

/** Only GOODWILL lines carry a customer share. */
export function customerSharePctFor(
  costBearer: CostBearer | null | undefined,
  pct: number | null | undefined,
): Prisma.Decimal | null {
  return costBearer === CostBearer.GOODWILL && pct != null
    ? new Prisma.Decimal(pct)
    : null;
}
