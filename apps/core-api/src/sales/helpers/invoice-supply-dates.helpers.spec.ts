import { resolveSupplyDatesUpdate } from './invoice-supply-dates.helpers.js';

const stored = {
  supply_date_from: new Date('2026-10-01T00:00:00.000Z'),
  supply_date_to: new Date('2026-10-05T00:00:00.000Z'),
};
const empty = { supply_date_from: null, supply_date_to: null };

describe('resolveSupplyDatesUpdate', () => {
  it('writes nothing when the request carries no supply dates', () => {
    expect(resolveSupplyDatesUpdate({}, stored)).toEqual({});
  });

  it('stores a single supply date', () => {
    expect(
      resolveSupplyDatesUpdate({ supplyDateFrom: '2026-11-30' }, empty),
    ).toEqual({
      supply_date_from: new Date('2026-11-30T00:00:00.000Z'),
      supply_date_to: null,
    });
  });

  it('stores a period and keeps the stored end when only the start changes', () => {
    expect(
      resolveSupplyDatesUpdate({ supplyDateFrom: '2026-10-02' }, stored),
    ).toEqual({
      supply_date_from: new Date('2026-10-02T00:00:00.000Z'),
      supply_date_to: stored.supply_date_to,
    });
  });

  it('clears both dates with null', () => {
    expect(
      resolveSupplyDatesUpdate(
        { supplyDateFrom: null, supplyDateTo: null },
        stored,
      ),
    ).toEqual(empty);
  });

  it('rejects an end before the start', () => {
    expect(() =>
      resolveSupplyDatesUpdate(
        { supplyDateFrom: '2026-11-10', supplyDateTo: '2026-11-09' },
        empty,
      ),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'INVOICE_SUPPLY_PERIOD_INVALID',
        }),
      }),
    );
  });

  it('rejects an end without a start', () => {
    expect(() =>
      resolveSupplyDatesUpdate({ supplyDateTo: '2026-11-09' }, empty),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'INVOICE_SUPPLY_PERIOD_INVALID',
        }),
      }),
    );
  });

  it('rejects an impossible calendar date', () => {
    expect(() =>
      resolveSupplyDatesUpdate({ supplyDateFrom: '2026-02-30' }, empty),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'INVOICE_SUPPLY_DATE_INVALID',
        }),
      }),
    );
  });
});
