/**
 * AUT-3915: `workshop_orders.intake_snapshot` repeats old notes, the callback number and storage internals of the
 * payer approval. Answers that pass an order row through drop it.
 */
export function omitIntakeSnapshot<T>(order: T): T {
  if (!order || typeof order !== 'object') return order;
  const {
    intake_snapshot: _snapshot,
    mileage_before_intake: _mileage,
    ...rest
  } = order as T & {
    intake_snapshot?: unknown;
    mileage_before_intake?: unknown;
  };
  void _snapshot;
  void _mileage;
  return rest as T;
}
