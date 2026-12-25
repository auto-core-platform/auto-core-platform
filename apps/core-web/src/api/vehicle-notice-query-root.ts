/** Root of every vehicle notice query. Its own module, so the `workshop/` files can invalidate it without an import cycle. */
export const VEHICLE_NOTICES_QUERY_ROOT = ['vehicle-notices'] as const
