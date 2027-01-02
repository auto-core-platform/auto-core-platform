import { describe, expect, it } from 'vitest';
import { validateMigrationCsvScalar } from './migration-csv-scalar.validation.js';

describe('validateMigrationCsvScalar signed amounts', () => {
  it('accepts negative amounts on open items only', () => {
    expect(
      validateMigrationCsvScalar(
        'open_items.csv',
        '-12.00',
        'remaining_amount',
      ),
    ).toBeNull();
    expect(
      validateMigrationCsvScalar('open_items.csv', '-12.00', 'original_amount'),
    ).toBeNull();
    expect(
      validateMigrationCsvScalar('open_items.csv', '-12.0', 'remaining_amount'),
    ).not.toBeNull();
    expect(
      validateMigrationCsvScalar('vehicles.csv', '-12.00', 'retail_price'),
    ).not.toBeNull();
  });

  it('lets a negative order line through to its own row check, but keeps its format', () => {
    const check = (file: string, value: string, column: string) =>
      validateMigrationCsvScalar(file, value, column);
    const lines = 'open_order_lines.csv';
    expect(check(lines, '-12.00', 'net_amount')).toBeNull();
    expect(check(lines, '-12.00', 'unit_price_net')).toBeNull();
    expect(check(lines, '-1.000', 'quantity')).toBeNull();
    expect(check(lines, '-1.0', 'quantity')).not.toBeNull();
    expect(
      check(lines, '-1.00', 'allocated_order_discount_net'),
    ).not.toBeNull();
    expect(check('stock_opening.csv', '-1.000', 'quantity')).not.toBeNull();
  });
});
