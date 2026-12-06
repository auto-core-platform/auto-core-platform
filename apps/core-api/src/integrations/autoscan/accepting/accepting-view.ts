import type { Prisma, PurchaseOrderStatus } from '@prisma/client';

/** One purchase order line: the contract's `ArticleAcceptingLineItem`. */
export type AcceptingLineView = {
  /** `PurchaseOrderItem.id`: the contract `Id`. */
  id: string;
  sku: string;
  externalArticleId: string | null;
  name: string;
  unit: string;
  ean: string | null;
  oemNumbers: string[];
  /** Ordered quantity. */
  target: Prisma.Decimal;
  /** `quantity_received`. */
  actual: Prisma.Decimal;
  /** Number of the workshop order whose reservation takes this line: it goes to the job tote. */
  reservedForOrder: string | null;
  /** Minutes between the two bookings of a likely duplicate, while the hint is still shown. */
  duplicateMinutes: number | null;
};

export type AcceptingView = {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  vendorNumber: string;
  vendorName: string;
  createdAt: Date;
  lines: AcceptingLineView[];
};
