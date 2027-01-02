import { ForbiddenException } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export const INVENTORY_STOCK_MUTATION_ROLES = ['OWNER', 'ADMIN'] as const;

export const INVENTORY_MUTATION_FORBIDDEN_CODE = 'INVENTORY_MUTATION_FORBIDDEN';

/** AUT-1474: coded 403 without role names; the client shows the DE/EN text for the code. */
export function inventoryMutationForbidden(): ForbiddenException {
  return new ForbiddenException({
    code: INVENTORY_MUTATION_FORBIDDEN_CODE,
    message: 'You are not allowed to receive, adjust, or edit inventory items.',
  });
}

export function assertCanMutateInventoryStock(role: string | undefined): void {
  if (
    (role &&
      (INVENTORY_STOCK_MUTATION_ROLES as readonly string[]).includes(role)) ||
    TenantContextStorage.isGrantedByCustomRole()
  ) {
    return;
  }
  throw inventoryMutationForbidden();
}

/**
 * Opening stock of a new item: the route is opened by the right to create items, so a custom role also needs a
 * right that books stock (AUT-4919).
 */
export function assertCanBookOpeningStock(role: string | undefined): void {
  assertCanMutateInventoryStock(role);
  if (
    (
      INVENTORY_STOCK_MUTATION_ROLES as readonly (string | undefined)[]
    ).includes(role)
  ) {
    return;
  }
  const custom = TenantContextStorage.getCustomRolePermissions();
  if (!custom.has('stock.receive') && !custom.has('stock.adjust')) {
    throw inventoryMutationForbidden();
  }
}
