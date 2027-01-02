import { attachPickerlDue } from '../vehicle/pickerl/attach-pickerl-due.js';

type StockPickerlRow = Parameters<typeof attachPickerlDue>[0] & {
  /** Kept by DB triggers: disagreeing records, import conflict or open negative result (AUT-1820). */
  pickerl_forced_unknown?: boolean;
};

/**
 * AUT-3604: the stock detail carries the §57a due state computed from the vehicle's own records,
 * so detail and sale show it without a second request and nothing is stored twice.
 */
export function withStockPickerl<T extends StockPickerlRow>(
  vehicle: T,
  onDate: Date,
) {
  const attached = attachPickerlDue(vehicle, onDate);
  // The forced state is a §57a one; a German vehicle only shows its HU/AU date.
  if (!vehicle.pickerl_forced_unknown || vehicle.hu_au_applies) return attached;
  return {
    ...attached,
    pickerl_due: { ...attached.pickerl_due, status: 'UNKNOWN' as const },
  };
}
