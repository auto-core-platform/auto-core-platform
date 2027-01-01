import type {
  Customer,
  DiscountType,
  InvoiceLineKind,
  Prisma,
} from '@prisma/client';
import type { InvoiceSnapshotOrderingCustomer } from '../invoice-snapshot-v2.js';

/** One delivery note of a collective invoice (AUT-4537). */
export interface CollectiveInvoiceDelivery {
  id: string;
  number: string;
  /** YYYY-MM-DD */
  date: string;
  salesOrderId: string;
  orderNumber: string;
  /** AUT-4910: the customer's order number of that order. */
  customerOrderNumber?: string;
  /** Only set when it is not the recipient. */
  orderingCustomer: InvoiceSnapshotOrderingCustomer | null;
}

export interface CollectiveInvoiceLine {
  /** Id of the future invoice item. */
  itemId: string;
  deliveryId: string;
  deliveryLineId: string;
  /** Not in the snapshot; the caller writes it to the invoice item. */
  catalogItemId: string | null;
  description: string;
  partNumber: string | null;
  unit: string | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  discountType: DiscountType | null;
  discountValue: Prisma.Decimal | null;
  /** The open net frozen at the handover; never computed again. */
  net: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  revenueGroupId: number | null;
  revenueGroupName: string | null;
  /** AUT-4908: exchange part, core charge or deposit; absent on an ordinary line. */
  lineKind?: InvoiceLineKind;
  /** AUT-4908: invoice item id of the part a core line belongs to. */
  linkedItemId?: string;
}

export interface CollectiveInvoiceInput {
  tenantId: string;
  siteId: string;
  legalEntityId: string;
  /** Chosen before the write; the preview passes any uuid. */
  invoiceId: string;
  /** Read once together with the source; never read again here. */
  recipient: Customer;
  /** YYYY-MM */
  billingMonth: string;
  timeZone: string;
  issueDate: Date;
  committedAt: Date;
  sourceFingerprint: string;
  /** Ordered by date and number. */
  deliveries: CollectiveInvoiceDelivery[];
  /** Ordered by delivery and position. */
  lines: CollectiveInvoiceLine[];
}

/** Why a collective invoice cannot be issued now. */
export interface CollectiveInvoiceProblem {
  code: string;
  missingFields?: string[];
  /** 1-based line inside this part. */
  lineNumber?: string;
  taxRate?: string;
}
