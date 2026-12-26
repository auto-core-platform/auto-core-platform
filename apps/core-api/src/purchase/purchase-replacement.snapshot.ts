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
};

export type SalesLineValues = {
  catalog_item_id: string | null;
  description: string;
  quantity: string;
  unit_price: string;
  total: string;
  line_discount_value: string | null;
  replaces_item_no: string | null;
  replacement_list_price: string | null;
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
  }>;
  createdWorkshopLineIds: string[];
  reservations: Array<{ id: string; before: ReservationValues }>;
  createdReservationIds: string[];
  salesLines: Array<{
    id: string;
    before: SalesLineValues;
    after: Pick<SalesLineValues, 'catalog_item_id' | 'quantity'>;
  }>;
  createdSalesLineIds: string[];
  salesOrders: Array<{ id: string; total_amount: string }>;
  successor: { itemId: string; previous: string | null } | null;
};

export function emptySnapshot(): UndoSnapshot {
  return {
    orderLines: [],
    newOrderLineIds: [],
    workshopLines: [],
    createdWorkshopLineIds: [],
    reservations: [],
    createdReservationIds: [],
    salesLines: [],
    createdSalesLineIds: [],
    salesOrders: [],
    successor: null,
  };
}
