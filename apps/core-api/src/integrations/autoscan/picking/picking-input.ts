import { BadRequestError } from '../../../common/errors/application-errors.js';
import { readString } from '../soap/soap-xml.js';
import { pickingRefusal } from './picking-errors.js';

/** A `PickLineItem` request reduced to what the pick needs: the list, the line and an optional set number. */
export type PickInput = {
  listNumber: string;
  lineId: string;
  setNumber: string | undefined;
};

/** The one list identity a request names: `PickingListId` and `PickingListNumber` must agree when both are sent. */
export function readListNumber(
  request: Record<string, unknown>,
  keys: readonly string[],
): string {
  const values = [
    ...new Set(keys.flatMap((key) => readString(request, key)?.trim() || [])),
  ];
  if (values.length > 1) {
    throw pickingRefusal('INVALID_PICK');
  }
  if (values.length === 0) {
    throw new BadRequestError('The picking list is required');
  }
  return values[0];
}

/**
 * Reads a `PickLineItem` request. The quantity must be exactly one whole set: the tyre hotel has no partial pick,
 * and `FinishPicking` carries no booking of its own.
 */
export function parsePickInput(request: Record<string, unknown>): PickInput {
  const lineId = readString(request, 'PickingLineItemId')?.trim();
  if (!lineId) {
    throw new BadRequestError('PickingLineItemId is required');
  }
  const quantity = Number(readString(request, 'PickedQuantity')?.trim());
  if (quantity !== 1) {
    throw pickingRefusal('INVALID_PICK');
  }
  return {
    listNumber: readListNumber(request, ['PickingListId', 'PickingListNumber']),
    lineId,
    setNumber: readString(request, 'Number')?.trim() || undefined,
  };
}
