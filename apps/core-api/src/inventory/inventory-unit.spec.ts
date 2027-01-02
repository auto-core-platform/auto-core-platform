import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assertInventoryUnit, INVENTORY_UNITS } from './inventory-unit.js';

describe('assertInventoryUnit', () => {
  it.each(INVENTORY_UNITS)('accepts %s', (unit) => {
    expect(assertInventoryUnit(unit)).toBe(unit);
  });

  it.each(['banane', '', 'PCS', 'Stk'])('rejects %j with a code', (unit) => {
    try {
      assertInventoryUnit(unit);
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVENTORY_UNIT_INVALID',
      });
    }
  });
});
