import { describe, expect, it } from 'vitest';
import { ImportEntityType } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  assertImplementedImportEntityType,
  parseImportEntityType,
} from './import-entity-type.guard.js';

describe('import type handler registry', () => {
  it('accepts implemented import entity types', () => {
    for (const entityType of [
      ImportEntityType.CUSTOMER,
      ImportEntityType.LABOR_OPERATION,
      ImportEntityType.LABOR_PRICE_GROUP,
      ImportEntityType.LABOR_PACKAGE,
      ImportEntityType.LABOR_STANDARD_TIME,
      ImportEntityType.VEHICLE_PARTY,
      ImportEntityType.VEHICLE_DUE_DATE,
      ImportEntityType.VENDOR,
      ImportEntityType.PART,
      ImportEntityType.TYRE_SET,
      ImportEntityType.LEGACY_INVOICE,
      ImportEntityType.LEGACY_SERVICE_ORDER,
      ImportEntityType.LEGACY_OPEN_ITEM,
      ImportEntityType.OPEN_WORKSHOP_ORDER,
      ImportEntityType.VEHICLE_NOTICE,
    ]) {
      expect(parseImportEntityType(entityType)).toBe(entityType);
      expect(() => assertImplementedImportEntityType(entityType)).not.toThrow();
    }
  });

  it('rejects schema-only import entity types with IMPORT_INVALID_ENTITY_TYPE', () => {
    // Every enum value has a handler since AUT-631: a made-up value stands for the next one.
    for (const entityType of ['SCHEMA_ONLY_TYPE' as ImportEntityType]) {
      expect(() => parseImportEntityType(entityType)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: IMPORT_ERROR_CODES.INVALID_ENTITY_TYPE,
          }),
        }),
      );
      expect(() => assertImplementedImportEntityType(entityType)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: IMPORT_ERROR_CODES.INVALID_ENTITY_TYPE,
          }),
        }),
      );
    }
  });

  it('rejects unknown entity type strings', () => {
    expect(() => parseImportEntityType('NOT_A_REAL_TYPE')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: IMPORT_ERROR_CODES.INVALID_ENTITY_TYPE,
        }),
      }),
    );
  });
});
