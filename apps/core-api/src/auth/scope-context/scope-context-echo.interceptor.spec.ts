import { describe, expect, it } from '@jest/globals';
import { SCOPE_CONTEXT_ECHO_PATHS } from './scope-context.constants.js';

describe('ScopeContext echo routes (AUT-937)', () => {
  it('lists every cursor list and capped-count echo path', () => {
    expect(SCOPE_CONTEXT_ECHO_PATHS).toEqual([
      '/api/credit-notes',
      '/api/credit-notes/capped-count',
      '/api/customers',
      '/api/customers/capped-count',
      '/api/inventory',
      '/api/inventory/capped-count',
      '/api/inventory-counts',
      '/api/inventory-counts/capped-count',
      '/api/purchase-invoices',
      '/api/purchase-invoices/capped-count',
      '/api/purchase-orders',
      '/api/purchase-orders/capped-count',
      '/api/sales/invoices',
      '/api/sales/invoices/capped-count',
      '/api/sales/invoices/aggregate',
      '/api/sales-orders',
      '/api/sales-orders/capped-count',
      '/api/tyre-sets',
      '/api/tyre-sets/capped-count',
      '/api/vendors',
      '/api/vendors/capped-count',
      '/api/vehicles',
      '/api/vehicles/capped-count',
      '/api/vehicle-stock',
      '/api/vehicle-stock/capped-count',
      '/api/vehicle-stock/gewaehrleistung-due',
      '/api/vehicle-stock/gewaehrleistung-due/capped-count',
      '/api/workshop/estimates',
      '/api/workshop/estimates/capped-count',
      '/api/workshop/orders',
      '/api/workshop/orders/capped-count',
    ]);
  });
});
