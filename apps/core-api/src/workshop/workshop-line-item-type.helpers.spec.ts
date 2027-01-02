import { describe, expect, it } from 'vitest';
import { WorkshopLineItemType } from '@prisma/client';
import {
  partExecutionStatusForNewLine,
  resolveWorkshopLineItemType,
} from './workshop-line-item-type.helpers.js';

describe('workshop-line-item-type.helpers', () => {
  it('maps MCP line types to Prisma enums', () => {
    expect(resolveWorkshopLineItemType('LABOR')).toBe(
      WorkshopLineItemType.LABOR,
    );
    expect(resolveWorkshopLineItemType('PART')).toBe(WorkshopLineItemType.PART);
    expect(resolveWorkshopLineItemType('FEE')).toBe(WorkshopLineItemType.FEE);
    expect(resolveWorkshopLineItemType('unknown')).toBe(
      WorkshopLineItemType.PART,
    );
  });

  it('only catalog-backed parts get PENDING_PICK on create', () => {
    expect(
      partExecutionStatusForNewLine(
        WorkshopLineItemType.PART,
        'catalog-item-1',
      ),
    ).toBe('PENDING_PICK');
    expect(partExecutionStatusForNewLine(WorkshopLineItemType.PART)).toBeNull();
    expect(partExecutionStatusForNewLine(WorkshopLineItemType.FEE)).toBeNull();
    expect(
      partExecutionStatusForNewLine(WorkshopLineItemType.LABOR),
    ).toBeNull();
  });
});
