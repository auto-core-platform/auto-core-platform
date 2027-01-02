import { describe, expect, it } from 'vitest';
import { resolveInventoryCountName } from './inventory-count-default-name.js';

describe('resolveInventoryCountName (AUT-2561)', () => {
  it.each([
    {
      label: 'no name -> default in de-AT format',
      typed: undefined,
      effectiveDate: '2026-12-14',
      areaName: 'Wien',
      expected: 'Inventur 14.12.2026 – Wien',
    },
    {
      label: 'blank name is treated as missing',
      typed: '   ',
      effectiveDate: '2026-12-14T00:00:00.000Z',
      areaName: 'Lager A',
      expected: 'Inventur 14.12.2026 – Lager A',
    },
    {
      label: 'typed name is kept (trimmed)',
      typed: ' Jahresinventur ',
      effectiveDate: '2026-12-14',
      areaName: 'Wien',
      expected: 'Jahresinventur',
    },
  ])('$label', ({ typed, effectiveDate, areaName, expected }) => {
    expect(resolveInventoryCountName({ typed, effectiveDate, areaName })).toBe(
      expected,
    );
  });
});
