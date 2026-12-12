import { isValidIsoDate } from '../../../workshop/workshop-planner.time.js';

const PREFIX = 'DO:';

/**
 * The scanner number of a tyre hotel picking list: the site-local day and the code of the tyre warehouse
 * (unique per site), so the number is stable across refreshes and says which scope it belongs to.
 */
export const pickingListNumber = (
  date: string,
  warehouseCode: string,
): string => `${PREFIX}${date}:${warehouseCode}`;

/** The day and warehouse code of a list number; null when it is not one of ours. */
export function parsePickingListNumber(
  value: string,
): { date: string; warehouseCode: string } | null {
  if (!value.startsWith(PREFIX)) {
    return null;
  }
  const rest = value.slice(PREFIX.length);
  const date = rest.slice(0, 10);
  const warehouseCode = rest.slice(11);
  if (!isValidIsoDate(date) || rest[10] !== ':' || !warehouseCode) {
    return null;
  }
  return { date, warehouseCode };
}
