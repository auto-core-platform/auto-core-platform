import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { suggestSplit } from './stock-transfer-document-lines.js';
import { buildStockTransferHistory } from './stock-transfer-history.mapper.js';
import {
  redactStoredCommandResponse,
  type SerializedStockTransfer,
} from './stock-transfer-serializer.js';
import {
  allocateReturn,
  resolveShipSources,
  shipSourceData,
} from './stock-transfer-source-bins.js';

const line = (preset: string | null = null, approved = 5) => ({
  id: 'l1',
  approved_qty: new Prisma.Decimal(approved),
  source_location_id: preset,
  catalog_item: { sku: 'OF-1', unit: 'piece' },
});

const split = (...entries: Array<[string, number]>) => [
  {
    id: 'l1',
    sources: entries.map(([locationId, quantity]) => ({
      locationId,
      quantity,
    })),
  },
];

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { getResponse(): { code: string } }).getResponse().code;
  }
  return null;
};

describe('resolveShipSources (AUT-3547)', () => {
  it('takes a split that adds up to the approved quantity', () => {
    const allocations = resolveShipSources(
      [line()],
      split(['a', 3], ['b', 2]),
    ).get('l1')!;
    expect(shipSourceData(null, allocations)).toEqual({
      source_location_id: 'a',
      source_bins: [
        { locationId: 'a', quantity: '3', returnedQty: '0' },
        { locationId: 'b', quantity: '2', returnedQty: '0' },
      ],
    });
  });

  it('keeps a preset bin as the first bin of a split', () => {
    const allocations = resolveShipSources(
      [line('b')],
      split(['a', 3], ['b', 2]),
    ).get('l1')!;
    expect(shipSourceData('b', allocations).source_location_id).toBe('b');
  });

  it.each([
    ['too little', split(['a', 3], ['b', 1])],
    ['too much', split(['a', 3], ['b', 3])],
    ['one bin twice', split(['a', 3], ['a', 2])],
    [
      'split and single bin together',
      [{ ...split(['a', 3], ['b', 2])[0], sourceLocationId: 'a' }],
    ],
  ])('rejects %s', (_name, requested) => {
    expect(codeOf(() => resolveShipSources([line()], requested))).toBe(
      'STOCK_TRANSFER_SOURCE_SPLIT_MISMATCH',
    );
  });

  it('rejects a split that leaves out the preset bin', () => {
    expect(
      codeOf(() => resolveShipSources([line('c')], split(['a', 3], ['b', 2]))),
    ).toBe('STOCK_TRANSFER_SOURCE_BIN_FROZEN');
  });

  it('rejects a split on a line without approved quantity', () => {
    expect(
      codeOf(() =>
        resolveShipSources(
          [line(null, 0), { ...line(), id: 'l2' }],
          [
            ...split(['a', 1]),
            { id: 'l2', sources: [{ locationId: 'a', quantity: 5 }] },
          ],
        ),
      ),
    ).toBe('STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED');
  });

  it('stores no split for a single bin', () => {
    const allocations = resolveShipSources([line()], split(['a', 5])).get('l1');
    expect(shipSourceData(null, allocations)).toEqual({
      source_location_id: 'a',
    });
  });
});

describe('allocateReturn (AUT-3547)', () => {
  const shipped = {
    source_location_id: 'a',
    source_bins: [
      { locationId: 'a', quantity: '3', returnedQty: '0' },
      { locationId: 'b', quantity: '2', returnedQty: '0' },
    ],
  };

  it('books back per bin in ship order and remembers what each got', () => {
    const first = allocateReturn(shipped, 4);
    expect(first.parts).toEqual([
      { locationId: 'a', quantity: 3 },
      { locationId: 'b', quantity: 1 },
    ]);
    const second = allocateReturn(
      { ...shipped, source_bins: first.sourceBins },
      1,
    );
    expect(second.parts).toEqual([{ locationId: 'b', quantity: 1 }]);
    expect(second.sourceBins!.map((share) => share.returnedQty)).toEqual([
      '3',
      '2',
    ]);
  });

  it('returns to the one bin of an unsplit line', () => {
    expect(allocateReturn({ source_location_id: 'a' }, 2)).toEqual({
      parts: [{ locationId: 'a', quantity: 2 }],
      sourceBins: null,
    });
  });
});

describe('suggestSplit (AUT-3547)', () => {
  const bins = [
    { locationId: 'a', code: 'A01', qty: '1' },
    { locationId: 'b', code: 'A02', qty: '4' },
    { locationId: 'c', code: 'A03', qty: '3' },
  ];

  it('uses the fewest bins, fullest first', () => {
    expect(suggestSplit(bins, new Prisma.Decimal(5), null)).toEqual([
      { code: 'A02', quantity: '4' },
      { code: 'A03', quantity: '1' },
    ]);
  });

  it('starts with the preset bin', () => {
    expect(suggestSplit(bins, new Prisma.Decimal(5), 'a')).toEqual([
      { code: 'A01', quantity: '1' },
      { code: 'A02', quantity: '4' },
    ]);
  });

  it.each([
    ['one bin is enough', 4, null],
    ['the site holds too little', 9, null],
    ['the preset bin is empty', 5, 'gone'],
  ])('suggests nothing when %s', (_name, needed, preset) => {
    expect(suggestSplit(bins, new Prisma.Decimal(needed), preset)).toBeNull();
  });
});

describe('source bins stay with the source site (AUT-3547)', () => {
  it('drops the split from a replayed response for a destination-only caller', () => {
    const stored = {
      requestedByUserId: 'u1',
      lines: [{ sourceBins: [{ code: 'A01' }] }],
    } as unknown as SerializedStockTransfer;
    expect(
      redactStoredCommandResponse(stored, false).lines[0].sourceBins,
    ).toBeNull();
  });

  it.each([
    [true, 'A01'],
    [false, null],
  ])(
    'names the bin of a shipped history line only with source access (%s)',
    (includeSourceBin, expected) => {
      const events = buildStockTransferHistory({
        tenantId: 't1',
        includeSourceBin,
        transfer: {
          createdAt: new Date(0),
          status: 'SHIPPED',
          from_site_id: 'from',
          to_site_id: 'to',
          requested_by_user_id: 'u1',
          approved_by_user_id: null,
          shipped_by_user_id: 'u1',
          reject_reason: null,
          cancel_reason: null,
        },
        returns: [],
        audit: [],
        ledger: [
          {
            id: 'r1',
            createdAt: new Date(1000),
            type: 'TRANSFER_OUT',
            site_id: 'from',
            quantity: '-3',
            created_by_user_id: 'u1',
            item: { sku: 'OF-1', name: 'Oil Filter' },
            location: { type: 'bin', code: 'A01' },
          },
        ],
        usersById: new Map(),
      });
      const shipped = events.find((event) => event.kind === 'SHIPPED')!;
      expect(shipped.lines[0].binCode).toBe(expected);
    },
  );
});
