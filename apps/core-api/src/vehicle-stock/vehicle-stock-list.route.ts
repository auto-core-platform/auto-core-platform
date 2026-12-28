import { parsePositiveListInt } from '../common/list-cursor/index.js';
import type { VehicleStockQueryService } from './vehicle-stock-query.service.js';
import type { VehicleStockListFilterParams } from './vehicle-stock-list-filters.js';

export type VehicleStockListQuery = VehicleStockListFilterParams & {
  search?: string;
  stockStatus?: string;
  page?: string;
  limit?: string;
  pageSize?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  pagination?: string;
  cursor?: string;
};

function parseOptionalLimit(
  limit?: string,
  pageSize?: string,
): number | undefined {
  return (
    parsePositiveListInt(limit, 'limit') ??
    parsePositiveListInt(pageSize, 'pageSize')
  );
}

function parseSortDirection(
  sortDirection?: 'asc' | 'desc',
): 'asc' | 'desc' | undefined {
  if (sortDirection === 'desc') {
    return 'desc';
  }
  if (sortDirection === 'asc') {
    return 'asc';
  }
  return undefined;
}

export function dispatchVehicleStockList(
  stock: VehicleStockQueryService,
  query: VehicleStockListQuery,
  scopeContextHeader?: string,
) {
  const parsedLimit = parseOptionalLimit(query.limit, query.pageSize);
  const sortDirection = parseSortDirection(query.sortDirection);
  const { make, price_max, standing_days_over } = query;
  const filters = { make, price_max, standing_days_over };
  if (query.pagination === 'cursor' || query.cursor) {
    return stock.listWithCursor(
      {
        ...filters,
        search: query.search,
        stock_status: query.stockStatus,
        limit: parsedLimit,
        sortField: query.sortField,
        sortDirection,
        cursor: query.cursor,
      },
      scopeContextHeader,
    );
  }
  return stock.list({
    ...filters,
    search: query.search,
    stock_status: query.stockStatus,
    page: parsePositiveListInt(query.page, 'page'),
    limit: parsedLimit,
    sortField: query.sortField,
    sortDirection,
  });
}
