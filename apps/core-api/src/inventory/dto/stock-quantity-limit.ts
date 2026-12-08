/**
 * Upper bound for a single stock quantity (receive, adjust, move, count entry).
 * Plausibility cap far below the numeric(10,3) column limit (9,999,999.999), so
 * oversized input is rejected with 400 instead of a database overflow (500).
 */
export const MAX_STOCK_QUANTITY_PER_BOOKING = 100_000;
