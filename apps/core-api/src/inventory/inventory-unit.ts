import { BadRequestException } from '@nestjs/common';

/** Allowed catalog item units (AUT-1466). `pcs` stays the stored default. */
export const INVENTORY_UNITS = ['pcs', 'l', 'm', 'kg', 'set'] as const;

export type InventoryUnit = (typeof INVENTORY_UNITS)[number];

export const INVENTORY_UNIT_INVALID = 'INVENTORY_UNIT_INVALID';

export function isInventoryUnit(value: string): value is InventoryUnit {
  return (INVENTORY_UNITS as readonly string[]).includes(value);
}

/** Returns the unit, or throws a coded 400 for anything outside the fixed list. */
export function assertInventoryUnit(value: string): InventoryUnit {
  if (!isInventoryUnit(value)) {
    throw new BadRequestException({
      code: INVENTORY_UNIT_INVALID,
      message: `Unit must be one of: ${INVENTORY_UNITS.join(', ')}.`,
    });
  }
  return value;
}
