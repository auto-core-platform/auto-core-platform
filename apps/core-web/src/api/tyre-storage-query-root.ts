/** Root of `tyreStorageKeys`, on its own so realtime can invalidate it without pulling in `./tyre-storage`. */
export const TYRE_STORAGE_QUERY_ROOT = ['tyre-sets'] as const
