import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import type { OrderLineView, OrderView } from './order-view.js';

export type LineReference = {
  lineId?: string;
  number?: string;
  jobNumber?: string;
};

/** The line a request names: by its `Id`, else by article `Number` (and `JobNumber` when the article repeats). */
export function findLine(view: OrderView, ref: LineReference): OrderLineView {
  if (ref.lineId) {
    const byId = view.lines.find((line) => line.id === ref.lineId);
    if (!byId) {
      throw new NotFoundError('Line item not found');
    }
    return byId;
  }
  if (!ref.number) {
    throw new BadRequestError('Line item Id or Number is required');
  }
  const matches = view.lines.filter(
    (line) =>
      line.sku === ref.number &&
      (!ref.jobNumber || line.jobId === ref.jobNumber),
  );
  if (matches.length === 0) {
    throw new NotFoundError('Line item not found');
  }
  if (matches.length > 1) {
    throw new BadRequestError('Line item is ambiguous');
  }
  return matches[0];
}
