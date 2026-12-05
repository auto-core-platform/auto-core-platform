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
});
