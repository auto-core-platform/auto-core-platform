import { describe, expect, it, vi } from 'vitest';
import {
  assertBinFree,
  binKey,
  sameBinLabels,
  suggestFreeBinLabel,
} from './tyre-bin-occupancy.js';

describe('suggestFreeBinLabel', () => {
  it('starts at R-01 on an empty rack', () => {
    expect(suggestFreeBinLabel([])).toBe('R-01');
  });

  it('skips taken numbers and fills gaps', () => {
    expect(suggestFreeBinLabel(['R-01', 'R-02', 'R-04'])).toBe('R-03');
  });

  it('is case-insensitive and ignores empty or unnumbered labels', () => {
    expect(suggestFreeBinLabel(['r-01', null, 'OBEN'])).toBe('R-02');
  });

  it('follows the scheme of the most used labels', () => {
    expect(suggestFreeBinLabel(['A-1', 'A-2', 'R-01'])).toBe('A-3');
  });

  it('follows the scheme of the typed label', () => {
    expect(suggestFreeBinLabel(['A-1', 'R-01'], 'r-01')).toBe('R-02');
  });

  it.each([
    [['R01-01'], 'R1-01', 'R1-02'],
    [['R1-01'], 'R01-01', 'R01-02'],
    [['R01-01'], 'R1-02', 'R1-02'],
    [['R01-01', 'R1-02'], 'r001-1', 'R001-03'],
  ])(
    'with %j taken and %s typed offers %s (AUT-4187)',
    (used, typed, expected) => {
      expect(suggestFreeBinLabel(used, typed)).toBe(expected);
    },
  );

  it('keeps the width of the existing labels', () => {
    expect(suggestFreeBinLabel(['F-001'])).toBe('F-002');
  });
});

describe('binKey (AUT-4187)', () => {
  it('treats Z-1, z-01 and Z-01 as the same bin', () => {
    expect(['Z-1', ' z-01 ', 'Z-01'].map(binKey)).toEqual([
      'Z-1',
      'Z-1',
      'Z-1',
    ]);
    expect(sameBinLabels(['Z-01', 'Z-10', null], 'z-1')).toEqual(['Z-01']);
  });

  it('keeps zeros that are part of the number', () => {
    expect(binKey('Z-10')).toBe('Z-10');
    expect(binKey('Z-100')).not.toBe(binKey('Z-1'));
    expect(binKey('R0')).toBe('R0');
  });
});

describe('assertBinFree (AUT-4187)', () => {
  const placement = {
    tenantId: 'tenant',
    siteId: 'site',
    locationId: 'rack',
    binLabel: 'Z-1',
    setId: 'own',
    confirmed: undefined,
    canReadCustomer: true,
  };
  const customer = {
    type: 'PRIVATE',
    first_name: 'Anna',
    last_name: 'Huber',
    company_name: null,
  };

  function tx(used: string[]) {
    return {
      storageLocation: {
        updateMany: vi
          .fn<(args: unknown) => Promise<unknown>>()
          .mockResolvedValue({ count: 1 }),
      },
      tyreSet: {
        findMany: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue(used.map((bin_label) => ({ bin_label }))),
        findFirst: vi
          .fn<(args: { where: unknown }) => Promise<unknown>>()
          .mockResolvedValue({ number: 'TS-000002', customer }),
      },
    };
  }

  it('refuses an occupied bin with the occupant and a free bin', async () => {
    const client = tx(['Z-01']);

    await expect(
      assertBinFree(client as never, placement),
    ).rejects.toMatchObject({
      response: {
        code: 'TYRE_BIN_OCCUPIED',
        params: { bin: 'Z-1', occupant: 'Anna Huber', freeBin: 'Z-02' },
      },
    });
    expect(client.storageLocation.updateMany).toHaveBeenCalledWith({
      where: { id: 'rack', tenant_id: 'tenant', site_id: 'site' },
      data: { site_id: 'site' },
    });
    expect(client.tyreSet.findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant',
      site_id: 'site',
      location_id: 'rack',
      status: 'IN_STORAGE',
      id: { not: 'own' },
      bin_label: { in: ['Z-01'] },
    });
  });

  it('never names the own bin of a set that already lies in the rack as free', async () => {
    const client = tx(['P-02']);
    client.tyreSet.findFirst
      .mockResolvedValueOnce({ number: 'TS-000002', customer })
      .mockResolvedValueOnce({ bin_label: 'P-01' });

    await expect(
      assertBinFree(client as never, { ...placement, binLabel: 'P-02' }),
    ).rejects.toMatchObject({
      response: { params: { bin: 'P-02', freeBin: 'P-03' } },
    });
    expect(client.tyreSet.findFirst.mock.calls[1][0].where).toEqual({
      tenant_id: 'tenant',
      site_id: 'site',
      location_id: 'rack',
      status: 'IN_STORAGE',
      id: 'own',
    });
  });

  it('names the set number without customer.read', async () => {
    await expect(
      assertBinFree(tx(['Z-01']) as never, {
        ...placement,
        canReadCustomer: false,
      }),
    ).rejects.toMatchObject({
      response: { params: { occupant: 'TS-000002' } },
    });
  });

  it('passes for a free or a confirmed bin', async () => {
    await expect(
      assertBinFree(tx(['Z-02']) as never, placement),
    ).resolves.toBeUndefined();
    await expect(
      assertBinFree(tx(['Z-01']) as never, { ...placement, confirmed: true }),
    ).resolves.toBeUndefined();
  });

  it('does nothing without a bin', async () => {
    const client = tx(['Z-01']);
    await assertBinFree(client as never, { ...placement, binLabel: null });
    expect(client.storageLocation.updateMany).not.toHaveBeenCalled();
  });
});
