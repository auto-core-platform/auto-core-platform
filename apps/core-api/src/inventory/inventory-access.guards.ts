import { ForbiddenException } from '@nestjs/common';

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
    role &&
    (INVENTORY_STOCK_MUTATION_ROLES as readonly string[]).includes(role)
  ) {
    return;
  }
  throw inventoryMutationForbidden();
}
