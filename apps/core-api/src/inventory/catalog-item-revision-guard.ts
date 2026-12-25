import { ConflictException } from '@nestjs/common';
import { isRecordNotFound } from './guarded-price/guarded-price.helpers.js';

/** Makes the write itself compare the revision, so two saves at once cannot both pass. */
export function revisionWhere(revision: number | undefined) {
  return revision === undefined ? {} : { revision: BigInt(revision) };
}

/** A guarded write that matched no row means the item was changed in the meantime. */
export function toRevisionError(
  error: unknown,
  revision: number | undefined,
): unknown {
  if (revision === undefined || !isRecordNotFound(error)) return error;
  return new ConflictException({
    code: 'CATALOG_ITEM_CHANGED',
    message: 'The item was changed in the meantime.',
  });
}
