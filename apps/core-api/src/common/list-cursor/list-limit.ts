import {
  invalidPaginationException,
  parsePositiveListInt,
} from './list-pagination.js';

/** Deepest row an offset page may reach, so a huge `page` never becomes a huge `skip`. */
const LIST_OFFSET_ROW_CEILING = 10_000;

/** Reads a 1-based `page` query value; no value is page 1, anything else but a whole number from 1 within the row ceiling is 400 `INVALID_PAGINATION`. */
export function parseListPage(raw: string | undefined, limit: number): number {
  const parsed = parsePositiveListInt(raw, 'page');
  if (parsed === undefined) {
    return 1;
  }
  if (parsed * limit > LIST_OFFSET_ROW_CEILING) {
    throw invalidPaginationException('page');
  }
  return parsed;
}
