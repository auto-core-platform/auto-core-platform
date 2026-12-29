/**
 * AUT-3915, AUT-4028: `workshop_orders.intake_snapshot` repeats old notes, the callback number and storage internals
 * of the payer approval; `cancel_snapshot` holds line ids, quantities, discounts and notice ids. Answers that pass
 * an order row through drop both.
 */
export function omitIntakeSnapshot<T>(order: T): T {
  if (!order || typeof order !== 'object') return order;
  const {
    intake_snapshot: _intake,
    cancel_snapshot: _cancel,
    ...rest
  } = order as T & { intake_snapshot?: unknown; cancel_snapshot?: unknown };
  void _intake;
  void _cancel;
  return rest as T;
}
