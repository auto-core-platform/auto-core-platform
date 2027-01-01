import type { DiscountType, InvoiceLineKind } from '@prisma/client';

/** What a confirmed replacement changed, stored as JSON so the undo can put it back. Decimals are strings. */
export type LineValues = {
  catalog_item_id: string | null;
  item_no: string;
  description: string;
  quantity: string;
  unit_price: string;
  gross_unit_price: string | null;
  part_execution_status: string | null;
  replaces_item_no: string | null;
  replacement_list_price: string | null;
  /** Stored for a job line that changes its article (AUT-644). */
  line_kind?: InvoiceLineKind | null;
  core_value_net?: string | null;
  /** Job lines only; absent in snapshots written before AUT-3889. */
  line_discount_type?: DiscountType | null;
  line_discount_value?: string | null;
};

/** A deleted core or deposit line, column by column, so the undo can write it again. */
export type StoredCoreLine = Record<string, string | number | boolean>;

export type SalesLineValues = {
  catalog_item_id: string | null;
  description: string;
  quantity: string;
  unit_price: string;
  total: string;
  line_discount_value: string | null;
  replaces_item_no: string | null;
  replacement_list_price: string | null;
  /** AUT-4908: only set where the line had them; the undo resets the others. */
  line_kind?: InvoiceLineKind;
  core_charge_unit_net?: string | null;
  core_charge_removed?: boolean;
  deposit_unit_net?: string;
  returned_core_quantity?: string;
};

export type ReservationValues = {
  quantity: string;
  status: string;
  purchase_order_item_id: string | null;
  detached: boolean;
};

export type UndoSnapshot = {
  orderLines: Array<{
    id: string;
    quantity: string;
    quantity_replaced: string;
    sales_order_id: string | null;
    sales_order_item_id: string | null;
  }>;
  newOrderLineIds: string[];
  workshopLines: Array<{
    id: string;
    before: LineValues;
    after: Pick<LineValues, 'catalog_item_id' | 'quantity'>;
    /** The linked lines of a retargeted line before the replacement. */
    coreLines?: StoredCoreLine[];
  }>;
  createdWorkshopLineIds: string[];
  /** Created lines as they were written, so the undo notices an edit. */
  createdLines: Array<{
    id: string;
    after: Pick<LineValues, 'catalog_item_id' | 'quantity'>;
  }>;
  /** What the job lines had reserved and staged right after the replacement (`reservationState`). */
  reservationState: string[];
  /** `after`: the units the reservation kept on its job line (0 once detached). */
  reservations: Array<{
    id: string;
    before: ReservationValues;
    after: string;
  }>;
  createdReservationIds: string[];
  salesLines: Array<{
    id: string;
    before: SalesLineValues;
    after: Pick<SalesLineValues, 'catalog_item_id' | 'quantity'>;
  }>;
  createdSalesLineIds: string[];
  salesOrderIds: string[];
  successor: { itemId: string; previous: string | null; set: string } | null;
};

export function emptySnapshot(): UndoSnapshot {
  return {
    orderLines: [],
    newOrderLineIds: [],
    workshopLines: [],
    createdWorkshopLineIds: [],
    createdLines: [],
    reservationState: [],
    reservations: [],
    createdReservationIds: [],
    salesLines: [],
    createdSalesLineIds: [],
    salesOrderIds: [],
    successor: null,
  };
}
