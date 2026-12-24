import type { VehicleCostVisibility } from '../vehicle-stock/vehicle-cost-visibility.js';

/** For handler specs whose subject is not cost redaction. */
export const passThroughCostVisibility = {
  redact: <T>(value: T) => Promise.resolve(value),
} as unknown as VehicleCostVisibility;
