import type {
  Prisma,
  SalesOrderStatus,
  WorkshopOrderStatus,
} from '@prisma/client';

export type OrderStorageView = {
  code: string;
  name: string;
  quantity: Prisma.Decimal;
};

/** One part line with a reservation: the contract's `CustomerOrderArticleLineItem`. */
export type OrderLineView = {
  /** `WorkshopTaskLineItem.id`: the contract `Id`. */
  id: string;
  jobId: string;
  sku: string;
  externalArticleId: string | null;
  name: string;
  unit: string;
  ean: string | null;
  oemNumbers: string[];
  /** Reservation quantity. */
  target: Prisma.Decimal;
  /** `quantity_staged + quantity_consumed`. */
  actual: Prisma.Decimal;
  /** Remainder of `OPEN` `ON_HAND` reservations: what `pickParts` accepts. */
  issuable: Prisma.Decimal;
  /** Remainder of requisition reservations that are not received yet. */
  awaiting: Prisma.Decimal;
  /** Bins to take from: the reserved bin first, then the others by available quantity and code. */
  storages: OrderStorageView[];
  /** The order's tote while something is staged. */
  actualStorageCodes: string[];
};

export type OrderJobView = { id: string; sequence: number; title: string };

export type OrderView = {
  /** Which document the contract order is; a sales order has no jobs and no tote. */
  kind: 'workshop' | 'sales';
  id: string;
  orderNumber: string;
  status: WorkshopOrderStatus | SalesOrderStatus;
  customerName: string;
  createdAt: Date;
  stagingLocationId: string | null;
  jobs: OrderJobView[];
  lines: OrderLineView[];
};
