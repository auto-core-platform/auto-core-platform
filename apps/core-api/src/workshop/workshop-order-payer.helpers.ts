import { WorkshopApproverKind, type Prisma } from '@prisma/client';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';

/** AUT-4588: what an order holds about the payer's approval; a new payer has given none of it. */
const CLEARED_PAYER_REFERENCES = {
  payer_order_number: null,
  payer_approval_number: null,
  payer_approval_limit_cents: null,
  payer_approval_date: null,
  payer_approval_name: null,
  payer_approval_recorded_at: null,
  payer_approval_document_bucket: null,
  payer_approval_document_key: null,
  payer_approval_document_name: null,
} as const;

function approverData(
  dto: UpdateWorkshopOrderDto,
): Prisma.WorkshopOrderUncheckedUpdateManyInput {
  if (dto.approverKind === undefined) return {};
  return {
    approver_kind: dto.approverKind,
    approver_customer_id:
      dto.approverKind === WorkshopApproverKind.CONTACT
        ? dto.approverCustomerId
        : null,
  };
}

/** Payer, approver and order number of an order update. `billToCustomerId` is only set when the payer changes. */
export function payerUpdateData(
  dto: UpdateWorkshopOrderDto,
): Prisma.WorkshopOrderUncheckedUpdateManyInput {
  return {
    ...(dto.billToCustomerId !== undefined
      ? {
          bill_to_customer_id: dto.billToCustomerId,
          ...CLEARED_PAYER_REFERENCES,
        }
      : {}),
    ...approverData(dto),
    ...(dto.payerOrderNumber !== undefined
      ? { payer_order_number: dto.payerOrderNumber?.trim() || null }
      : {}),
  };
}
