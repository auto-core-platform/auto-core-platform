import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  CostBearer,
  Prisma,
  TenantMemberRole,
} from '@prisma/client';
import { orderPayerOf } from './payer/order-payer.js';

/** AUT-4588: order number and approval of the payer (leasing or fleet company) on an invoice. */
export const PAYER_REFERENCE_MISSING_CODE = 'WORKSHOP_PAYER_REFERENCE_MISSING';
export const PAYER_REFERENCE_OVERRIDE_AUDIT_SOURCE =
  'workshop-payer-reference-override';

const OVERRIDE_ROLES: ReadonlySet<string> = new Set([
  TenantMemberRole.OWNER,
  TenantMemberRole.ADMIN,
]);

export type InvoicePayerReference = {
  order_number?: string;
  approval_number?: string;
  /** Calendar day, YYYY-MM-DD. */
  approval_date?: string;
  approval_name?: string;
};

export type PayerReferenceOrder = {
  payer_order_number?: string | null;
  payer_approval_number?: string | null;
  payer_approval_date?: Date | null;
  payer_approval_name?: string | null;
};

export type PayerReferenceInvoice = {
  cost_bearer?: CostBearer | null;
  workshop_order?: PayerReferenceOrder | null;
};

/** Warranty and goodwill invoices go to another payer, who asked for none of this. */
function payerOrderOf(
  invoice: PayerReferenceInvoice,
): PayerReferenceOrder | null {
  if (invoice.cost_bearer && invoice.cost_bearer !== CostBearer.CUSTOMER) {
    return null;
  }
  return invoice.workshop_order ?? null;
}

/** What the invoice prints and freezes; null when the order carries nothing of it. */
export function payerReferenceOf(
  invoice: PayerReferenceInvoice,
): InvoicePayerReference | null {
  const order = payerOrderOf(invoice);
  if (!order) return null;
  const date = order.payer_approval_date;
  const reference: InvoicePayerReference = {
    ...(order.payer_order_number
      ? { order_number: order.payer_order_number }
      : {}),
    ...(order.payer_approval_number
      ? { approval_number: order.payer_approval_number }
      : {}),
    ...(date ? { approval_date: date.toISOString().slice(0, 10) } : {}),
    ...(date && order.payer_approval_name
      ? { approval_name: order.payer_approval_name }
      : {}),
  };
  return Object.keys(reference).length > 0 ? reference : null;
}

/** The snapshot field; absent without any number, so other snapshots stay as they were. */
export function payerReferenceSnapshot(
  reference: InvoicePayerReference | null | undefined,
): { payer_reference?: InvoicePayerReference } {
  return reference ? { payer_reference: reference } : {};
}

export type MissingPayerReferences = {
  missingOrderNumber: boolean;
  missingApproval: boolean;
};

export function missingPayerReferences(
  invoice: PayerReferenceInvoice & {
    customer?: {
      requires_order_number?: boolean;
      requires_approval?: boolean;
    } | null;
  },
): MissingPayerReferences | null {
  const order = payerOrderOf(invoice);
  if (!order) return null;
  const missingOrderNumber = Boolean(
    invoice.customer?.requires_order_number && !order.payer_order_number,
  );
  const missingApproval = Boolean(
    invoice.customer?.requires_approval && !order.payer_approval_number,
  );
  return missingOrderNumber || missingApproval
    ? { missingOrderNumber, missingApproval }
    : null;
}

/**
 * Stops the invoice until the numbers the payer asks for are on the order. Owner and admin can go on with a reason,
 * which is kept in the audit trail of the order.
 */
export async function assertPayerReferencesPresent(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    invoice: Parameters<typeof missingPayerReferences>[0];
    overrideReason?: string | null;
    userId?: string | null;
    role?: string | null;
  },
): Promise<void> {
  const missing = missingPayerReferences(params.invoice);
  if (!missing) return;
  const reason = params.overrideReason?.trim();
  if (!reason) {
    throw new ConflictException({
      code: PAYER_REFERENCE_MISSING_CODE,
      message: 'The payer requires numbers that are not on the order.',
      ...missing,
    });
  }
  if (!params.role || !OVERRIDE_ROLES.has(params.role)) {
    throw new ForbiddenException({
      code: 'WORKSHOP_PAYER_REFERENCE_OVERRIDE_FORBIDDEN',
      message: 'Only owner or admin can issue without the payer numbers.',
    });
  }
  await tx.auditLog.create({
    data: {
      tenant_id: params.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: params.orderId,
      action: AuditLogAction.UPDATE,
      actor_user_id: params.userId ?? null,
      actor_role: params.role,
      actor_type: AuditActorType.USER,
      source: PAYER_REFERENCE_OVERRIDE_AUDIT_SOURCE,
      after: { reason, ...missing },
    },
  });
}

export const SALES_ORDER_NUMBER_MISSING_CODE = 'SALES_ORDER_NUMBER_MISSING';
export const SALES_ORDER_NUMBER_OVERRIDE_AUDIT_SOURCE =
  'sales-order-number-override';

/**
 * AUT-4910: a sales order's number was given by its invoice recipient (bill_to, else the customer). An invoice to
 * somebody else neither prints nor accepts it, and the order keeps it.
 */
export function salesOrderNumberFor(
  order: {
    payer_order_number?: string | null;
    customer_id: string;
    bill_to_customer_id?: string | null;
  },
  recipientId: string,
): string | null {
  return orderPayerOf(order).customerId === recipientId
    ? (order.payer_order_number ?? null)
    : null;
}

/** The sales orders of an invoice that lack the number its recipient asks for (AUT-4910). */
export function salesOrdersMissingNumber<
  Order extends { payer_order_number?: string | null },
>(
  recipient: { requires_order_number?: boolean } | null | undefined,
  orders: readonly Order[],
): Order[] {
  if (!recipient?.requires_order_number) return [];
  return orders.filter((order) => !order.payer_order_number);
}

/**
 * AUT-4910: the workshop rule for sales invoices. The mark of the invoice recipient decides. Owner and admin can go
 * on with a reason, which is kept in the audit trail of every order without a number.
 */
export async function assertSalesOrderNumbersPresent(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    recipient: { requires_order_number?: boolean } | null | undefined;
    orders: readonly { id: string; payer_order_number?: string | null }[];
    overrideReason?: string | null;
    userId?: string | null;
    role?: string | null;
  },
): Promise<void> {
  const missing = salesOrdersMissingNumber(params.recipient, params.orders);
  if (missing.length === 0) return;
  const reason = params.overrideReason?.trim();
  if (!reason) {
    throw new ConflictException({
      code: SALES_ORDER_NUMBER_MISSING_CODE,
      message:
        'The invoice recipient requires an order number that is not on the order.',
      missingOrderNumber: true,
    });
  }
  if (!params.role || !OVERRIDE_ROLES.has(params.role)) {
    throw new ForbiddenException({
      code: 'SALES_ORDER_NUMBER_OVERRIDE_FORBIDDEN',
      message: 'Only owner or admin can issue without the order number.',
    });
  }
  await tx.auditLog.createMany({
    data: [...new Set(missing.map((order) => order.id))].map((id) => ({
      tenant_id: params.tenantId,
      entity_type: 'SalesOrder',
      entity_id: id,
      action: AuditLogAction.UPDATE,
      actor_user_id: params.userId ?? null,
      actor_role: params.role,
      actor_type: AuditActorType.USER,
      source: SALES_ORDER_NUMBER_OVERRIDE_AUDIT_SOURCE,
      after: { reason, missingOrderNumber: true },
    })),
  });
}

/** The draft's view of its sales order: the number only when the invoice goes to the order's recipient. */
export function draftSalesOrderRef<
  Order extends {
    payer_order_number?: string | null;
    customer_id: string;
    bill_to_customer_id?: string | null;
  },
>(order: Order | null | undefined, recipientId: string) {
  if (!order) return order;
  const applies = orderPayerOf(order).customerId === recipientId;
  return {
    ...order,
    payer_order_number: salesOrderNumberFor(order, recipientId),
    order_number_applies: applies,
  };
}
