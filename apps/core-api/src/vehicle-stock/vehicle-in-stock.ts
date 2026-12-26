import { VehicleStockStatus, type Vehicle } from '@prisma/client';
import { DEALER_INVENTORY_ROLES } from '../site/site.constants.js';

/**
 * AUT-4660: a car is in stock only with a dealer role and a stock status. The sale invoice clears the status
 * and makes the car a customer car, so `SOLD` alone does not tell a sold car apart.
 */
export function isDealerStock<
  T extends Pick<Vehicle, 'inventory_role' | 'stock_status'>,
>(vehicle: T | null): vehicle is T {
  return (
    vehicle !== null &&
    (DEALER_INVENTORY_ROLES as readonly string[]).includes(
      vehicle.inventory_role,
    ) &&
    vehicle.stock_status !== null &&
    vehicle.stock_status !== VehicleStockStatus.SOLD
  );
}
