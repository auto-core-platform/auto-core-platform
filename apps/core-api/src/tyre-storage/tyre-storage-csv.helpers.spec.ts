import { describe, expect, it } from 'vitest';
import {
  dueForSwapCsvLine,
  escapeCsvPhone,
  escapeCsvValue,
} from './tyre-storage-csv.helpers.js';
import type { TyreSetResponseDto } from './dto/tyre-set.dto.js';

describe('escapeCsvValue', () => {
  it.each(['=cmd', '@SUM(1)', '+SUM(1)', '-1+1', '\t=cmd', '\r=cmd'])(
    'prefixes the formula starter %j with an apostrophe',
    (value) => {
      expect(escapeCsvValue(value)).toBe(`'${value}`);
    },
  );

  it.each(['RACK-A', 'W-1130QA', 'max@example.com', '2026-04-15', ''])(
    'leaves the plain value %j untouched',
    (value) => {
      expect(escapeCsvValue(value)).toBe(value);
    },
  );

  it('quotes and doubles quotes for CSV special characters', () => {
    expect(escapeCsvValue('a,b')).toBe('"a,b"');
    expect(escapeCsvValue('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvValue('line\nbreak')).toBe('"line\nbreak"');
  });

  it('guards a formula that also needs quoting', () => {
    expect(escapeCsvValue('=HYPERLINK("x","y")')).toBe(
      '"\'=HYPERLINK(""x"",""y"")"',
    );
  });
});

describe('escapeCsvPhone', () => {
  it.each([
    '+43650113001',
    '+43 650 113001',
    '+43(650)113/001-2',
    '+43 650 113-001/2',
  ])('keeps the dialable phone %j without an apostrophe', (value) => {
    expect(escapeCsvPhone(value)).toBe(value);
  });

  it.each([
    '+SUM(1)',
    '+43abc',
    '=cmd',
    '@SUM',
    '-1+1',
    '\t+43650113001',
  ])('keeps the formula guard for the non-phone %j', (value) => {
    expect(escapeCsvPhone(value)).toBe(`'${value}`);
  });

  it('guards a phone-shaped formula injection even when quoting applies', () => {
    expect(escapeCsvPhone('+43650113001=HYPERLINK("x")')).toBe(
      '"\'+43650113001=HYPERLINK(""x"")"',
    );
  });

  it('leaves a non-E.164 number without a formula starter untouched', () => {
    expect(escapeCsvPhone('0043650113001')).toBe('0043650113001');
  });
});

describe('dueForSwapCsvLine', () => {
  const row: TyreSetResponseDto = {
    id: 'set-1',
    number: 'TS-000042',
    customerId: 'customer-1',
    vehicleId: null,
    siteId: 'site-1',
    locationId: 'loc-1',
    locationCode: 'RACK-A',
    label: 'Winterräder W-1130QA',
    season: 'WINTER',
    tyreCount: 4,
    rimType: 'NONE',
    brand: null,
    model: null,
    dimension: null,
    dotCodes: [],
    treadDepthMm: null,
    conditionNotes: null,
    status: 'IN_STORAGE',
    storedSince: '2026-01-10',
    plannedSwapOn: '2026-04-15',
    binLabel: 'B-4',
    customerName: 'Max Muster',
    customerPhone: '+43650113001',
    customerEmail: 'max@example.com',
    vehiclePlate: 'W-1130QA',
  };

  it('applies the phone exception only to the phone column', () => {
    const line = dueForSwapCsvLine(
      { ...row, customerName: '+43650113001', binLabel: '+43650113001' },
      'Winter',
    );

    expect(line.split(',')[3]).toBe("'+43650113001");
    expect(line.split(',')[4]).toBe('+43650113001');
    expect(line.split(',')[7]).toBe("'+43650113001");
  });

  it('writes the translated season label and the raw planned swap date', () => {
    const line = dueForSwapCsvLine(row, 'Winter');

    expect(line.split(',')[1]).toBe('Winter');
    expect(line.split(',')[2]).toBe('2026-04-15');
  });

  it('fills appointment, order number and condition for a booked urgent set', () => {
    const line = dueForSwapCsvLine(
      {
        ...row,
        nextWorkshopOrder: {
          id: 'order-1',
          orderNumber: 'WO-2026-0074',
          scheduledStartAt: '2026-12-01T08:00:00.000Z',
        },
        latestMeasurement: { worstStatus: 'URGENT' } as never,
      },
      'Winter',
    );
    const cells = line.split(',');

    expect(cells.slice(9)).toEqual([
      '2026-12-01T08:00:00.000Z',
      'WO-2026-0074',
      'URGENT',
    ]);
  });

  it('leaves the new columns empty without order or measurement', () => {
    const cells = dueForSwapCsvLine(row, 'Winter').split(',');

    expect(cells.slice(9)).toEqual(['', '', '']);
  });
});
