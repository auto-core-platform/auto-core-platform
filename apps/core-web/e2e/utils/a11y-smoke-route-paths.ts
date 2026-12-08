export const A11Y_SMOKE_IDS = {
  salesOrder: 'so-a11y-1',
  customer: 'cust-a11y-1',
  workshopOrder: 'ws-a11y-1',
  purchaseOrder: 'po-a11y-1',
  vendor: 'vendor-a11y-1',
  inventoryCount: 'count-a11y-1',
} as const;

export const A11Y_SMOKE_PATHS_BY_NAME = {
  'sales order detail': `/sales-orders/${A11Y_SMOKE_IDS.salesOrder}`,
  'customer detail': `/customers/${A11Y_SMOKE_IDS.customer}`,
  'workshop order detail': `/workshop/orders/${A11Y_SMOKE_IDS.workshopOrder}`,
  'purchase order detail': `/purchase-orders/${A11Y_SMOKE_IDS.purchaseOrder}`,
  'workshop board': '/workshop/board',
  'settings: overview': '/settings',
  'settings: finance': '/settings/finance',
  'settings: brands': '/settings/brands',
  'settings: storage locations': '/settings/locations',
  'settings: labor': '/settings/labor',
  'customers list with add customer dialog open': '/customers',
  'sales orders list': '/sales-orders',
  'purchase orders list': '/purchase-orders',
  'inventory list': '/inventory',
  'vehicle stock list': '/vehicle-stock',
  'vendors list': '/vendors',
  'inventory counts list': '/inventory-counts',
  'inventory count detail': `/inventory-counts/${A11Y_SMOKE_IDS.inventoryCount}`,
  'open campaigns list': '/vehicles/open-campaigns',
  'bank reconciliation': '/finance/bank-reconciliation',
  'booking requests': '/workshop/booking-requests',
  'legacy open items': '/finance/legacy-open-items',
  'receivables': '/finance/receivables',
  'tyre prepare list': '/workshop/tyre-storage/prepare',
  'tyre prepare print': '/workshop/tyre-storage/prepare/print',
  'mechanic leave': '/mechanic/leave',
} as const;

export const A11Y_SMOKE_ROUTE_PATHS: readonly string[] = Object.values(A11Y_SMOKE_PATHS_BY_NAME);
