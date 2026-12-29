import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

/**
 * Coded, client-safe errors of the parts pick. The English `message` is for logs; the client renders the code.
 * Params are strings so the global filter can forward them (CLIENT_SAFE_HTTP_ERROR_DETAIL_KEYS).
 */

export function pickQuantityExceedsReservedError(params: {
  lineId: string;
  itemNo: string;
  requested: string;
  available: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
    message: `Requested quantity ${params.requested} exceeds OPEN ON_HAND reservation quantity ${params.available} for line ${params.lineId}`,
    ...params,
  });
}

/** The pick asks for more than the line still has open (line quantity minus consumed and committed). */
export function pickQuantityExceedsLineError(params: {
  lineId: string;
  itemNo: string;
  requested: string;
  open: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE',
    message: `Requested quantity ${params.requested} exceeds the open line quantity ${params.open} for line ${params.lineId}`,
    ...params,
  });
}

export function pickQuantityNotWholeError(params: {
  itemNo: string;
  unit: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_QUANTITY_NOT_WHOLE',
    message: `Quantity for ${params.itemNo} must be a whole number for unit "${params.unit}"`,
    ...params,
  });
}

export function pickStagingIncompleteError(params: {
  lineId: string;
  itemNo: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_STAGING_INCOMPLETE',
    message: `Unable to stage the complete requested quantity for line ${params.lineId}`,
    ...params,
  });
}

export function pickLineNotCatalogBackedError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_LINE_NOT_CATALOG_BACKED',
    message: 'Only catalog-backed part lines can be picked.',
  });
}

export function pickSourceLocationUnavailableError(
  locationId: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_SOURCE_LOCATION_UNAVAILABLE',
    message: `Source location ${locationId} is not available in the active site`,
  });
}

export function pickSourceBinMissingError(
  itemNo: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_SOURCE_BIN_MISSING',
    message:
      'Every OPEN ON_HAND reservation must have an authorized source bin.',
    itemNo,
  });
}

export function pickStockMissingError(params: {
  itemId: string;
  locationId: string;
  itemNo: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_STOCK_MISSING',
    message: `No inventory stock exists for item ${params.itemId} at source location ${params.locationId}`,
    itemNo: params.itemNo,
  });
}

export function pickInsufficientStockError(params: {
  itemId: string;
  locationId: string;
  itemNo: string;
  requested: string;
  available: string;
}): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_INSUFFICIENT_STOCK',
    message: `Insufficient ATP for item ${params.itemId} at source location ${params.locationId}. Requested ${params.requested}.`,
    itemNo: params.itemNo,
    requested: params.requested,
    available: params.available,
  });
}

export function pickSourceStockUnavailableError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_SOURCE_STOCK_UNAVAILABLE',
    message: 'Source stock is not available for this reservation.',
  });
}

export function pickOrderNotEligibleError(
  status: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_ORDER_NOT_ELIGIBLE',
    message: `Workshop order status ${status} is not eligible for pick execution`,
  });
}

export function pickEstimateDeclinedError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_ESTIMATE_DECLINED',
    message: 'The estimate of this order was declined. Parts cannot be picked.',
  });
}

export function pickDestinationNotToteError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE',
    message: 'Destination location is not a staging tote.',
  });
}

export function pickToteMismatchError(): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_PICK_TOTE_MISMATCH',
    message: 'Workshop order is already linked to a different staging location',
  });
}

/** Any state change between reading and writing during a pick: reload and retry. */
export function pickChangedConcurrentlyError(
  message: string,
): ConflictException {
  return new ConflictException({
    code: 'WORKSHOP_PICK_CHANGED_CONCURRENTLY',
    message,
  });
}
