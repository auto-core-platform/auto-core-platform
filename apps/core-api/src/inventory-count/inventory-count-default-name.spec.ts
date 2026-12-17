import { resolveInventoryCountName } from './inventory-count-default-name.js';

describe('resolveInventoryCountName (AUT-2561)', () => {
  it('names an unnamed count "Inventur <Datum> – <Bereich>" in de-AT format', () => {
    expect(
      resolveInventoryCountName({
        typed: undefined,
        effectiveDate: '2026-12-14',
        areaName: 'Wien',
      }),
    ).toBe('Inventur 14.12.2026 – Wien');
  });

  it('treats a blank name as missing', () => {
    expect(
      resolveInventoryCountName({
        typed: '   ',
        effectiveDate: '2026-12-14T00:00:00.000Z',
        areaName: 'Lager A',
      }),
    ).toBe('Inventur 14.12.2026 – Lager A');
  });

  it('keeps a typed name unchanged (trimmed)', () => {
    expect(
      resolveInventoryCountName({
        typed: ' Jahresinventur ',
        effectiveDate: '2026-12-14',
        areaName: 'Wien',
      }),
    ).toBe('Jahresinventur');
  });
});
