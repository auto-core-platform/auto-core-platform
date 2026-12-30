/** Root of `tyrePrepareKeys`, on its own so order mutations can invalidate it without pulling in `./tyre-prepare`. */
export const TYRE_PREPARE_QUERY_ROOT = ['tyre-prepare'] as const
