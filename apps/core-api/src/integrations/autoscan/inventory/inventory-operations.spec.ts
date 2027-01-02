import { describe, expect, it } from 'vitest';
import { SCANNER_OPERATION_TABLE } from '../../../permissions/operation-table.scanner.js';
import { createInventoryHandlers } from './inventory-handlers.js';
import type { ScannerInventoryReadService } from './inventory-read.service.js';
import type { ScannerInventoryWriteService } from './inventory-write.service.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';

const EXPECTED = [
  'AddInventoryAcquisitionLineItem',
  'FinishInventoryAcquisition',
  'GetInventoryAcquisition',
  'GetInventoryAcquisitionSummaries',
  'InitInventoryAcquisition',
  'UpdateInventoryAcquisitionLineItem',
];

describe('inventory acquisition operations (AUT-1198)', () => {
  it('the scanner has no operation that creates, completes or posts a count', () => {
    const handlers = createInventoryHandlers(
      {} as ScannerSiteRunner,
      {} as ScannerInventoryReadService,
      {} as ScannerInventoryWriteService,
    );

    expect(handlers.map((h) => h.operation).sort()).toEqual(EXPECTED);
    expect(
      Object.entries(SCANNER_OPERATION_TABLE)
        .filter(([, entry]) => entry.module === 'INVENTORY')
        .map(([operation]) => operation)
        .sort(),
    ).toEqual(EXPECTED);
  });

  it('every operation needs the module flag and stock.count', () => {
    for (const operation of EXPECTED) {
      const entry =
        SCANNER_OPERATION_TABLE[
          operation as keyof typeof SCANNER_OPERATION_TABLE
        ];
      expect(entry.module).toBe('INVENTORY');
      expect(entry.operation.permissions).toEqual(['stock.count']);
    }
  });
});
