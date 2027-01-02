import { describe, expect, it } from 'vitest';
import {
  namesOrderNumber,
  namesPlate,
  runningNumber,
  shortInvoiceNumbers,
} from './bank-reference-evidence.js';

describe('shortInvoiceNumbers (AUT-2937)', () => {
  it.each([
    'Rechnung 76',
    'Re 76',
    're.76',
    'Nr. 76',
    'Re.Nr. 76',
    'Rechnungs-Nr. 0076',
    'Rechnung Nummer 76, danke',
    'Rg 76 vom 12.03.',
    'Rechnung 76 12.03.2026',
  ])('reads 76 from "%s"', (reference) => {
    expect(shortInvoiceNumbers(reference)).toEqual([76]);
  });

  it.each([
    '76',
    'Zahlung 76',
    'Kunden Nr. 76',
    'Auftrag-Nr. 76',
    'Kundennr 76',
    'Kaufvertrag Nr. 76',
    'Werkstattauftrag Nr. 76',
    'Reparaturauftrag Nr. 76',
    'Angebots-Nr. 76',
    'Kostenvoranschlag Nr. 76',
    'Polizze Nr. 76',
    'Rate Nr. 3',
    'Vertrag (Nr. 76)',
    'Vertrag 2024, Nr. 76',
    'Zahlung Nr. 76',
    'Rechnung 76,50',
    'Rechnung 76/2025',
    'Re 2026 0076',
    'RE-2026-0076',
    'Miete 76 EUR',
    '',
  ])('reads no short number from "%s"', (reference) => {
    expect(shortInvoiceNumbers(reference)).toEqual([]);
  });

  it('takes the last digit group of a number as the running number', () => {
    expect(runningNumber('RE-2026-0076')).toBe(76);
    expect(runningNumber('A4711')).toBeNull();
  });
});

describe('namesPlate (AUT-2937)', () => {
  it.each(['W-123UA', 'W 123 UA', 'w123ua', 'Service W-123 UA danke'])(
    'finds W123UA in "%s"',
    (reference) => {
      expect(namesPlate(reference, 'W123UA')).toBe(true);
    },
  );

  it.each(['W-124UA', 'SW-123UA', 'W-123UAB', ''])(
    'does not find it in "%s"',
    (reference) => {
      expect(namesPlate(reference, 'W123UA')).toBe(false);
    },
  );
});

describe('namesOrderNumber (AUT-2937)', () => {
  it.each([
    'WO-2026-0010',
    'WO 2026/0010',
    'Auftrag 2026-0010',
    'Auftragsnr. 2026 0010',
  ])('finds WO-2026-0010 in "%s"', (reference) => {
    expect(namesOrderNumber(reference, 'WO-2026-0010')).toBe(true);
  });

  it.each(['2026-0010', 'RE-2026-0010', 'SO-2026-0010', 'WO-2026-00100'])(
    'does not find it in "%s"',
    (reference) => {
      expect(namesOrderNumber(reference, 'WO-2026-0010')).toBe(false);
    },
  );
});
