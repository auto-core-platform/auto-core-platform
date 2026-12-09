import { VehicleStockStatus } from '@prisma/client';
import { resolveVehicleStockCursorSort } from './vehicle-stock-list-cursor.js';

describe('resolveVehicleStockCursorSort', () => {
  it('resolves stock_status as a nullable enum cursor sort', () => {
    expect(resolveVehicleStockCursorSort('stock_status', 'asc')).toEqual({
      field: 'stock_status',
      direction: 'asc',
      config: {
        prismaField: 'stock_status',
        valueKind: 'enum',
        nullable: true,
        enumOrder: Object.values(VehicleStockStatus),
      },
    });
  });

  it('sorts Standtage by the receipt date in the reverse direction', () => {
    expect(resolveVehicleStockCursorSort('stock_days', 'desc')).toEqual({
      field: 'stock_days',
      direction: 'asc',
      config: {
        prismaField: 'stock_received_at',
        valueKind: 'date',
        nullable: true,
        invertDirection: true,
      },
    });
    expect(resolveVehicleStockCursorSort('stock_days', 'asc').direction).toBe(
      'desc',
    );
  });

  it('resolves mileage as a nullable int cursor sort', () => {
    expect(resolveVehicleStockCursorSort('mileage', 'asc').config).toEqual({
      prismaField: 'mileage',
      valueKind: 'int',
      nullable: true,
    });
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'rejects inherited property name %s',
    (sortField) => {
      expect(() => resolveVehicleStockCursorSort(sortField, 'asc')).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );
});
