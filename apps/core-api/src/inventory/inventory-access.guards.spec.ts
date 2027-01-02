import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import {
  assertCanMutateInventoryStock,
  INVENTORY_MUTATION_FORBIDDEN_CODE,
} from './inventory-access.guards.js';

describe('assertCanMutateInventoryStock (AUT-1474)', () => {
  it.each(['OWNER', 'ADMIN'])('allows %s', (role) => {
    expect(() => assertCanMutateInventoryStock(role)).not.toThrow();
  });

  it.each(['SALES', 'TECH', undefined])(
    'answers 403 with a code and no role names for %s',
    (role) => {
      let error: unknown;
      try {
        assertCanMutateInventoryStock(role);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ForbiddenException);
      const body = (error as ForbiddenException).getResponse() as {
        code: string;
        message: string;
      };
      expect(body.code).toBe(INVENTORY_MUTATION_FORBIDDEN_CODE);
      expect(body.message).not.toMatch(/OWNER|ADMIN/);
    },
  );
});
