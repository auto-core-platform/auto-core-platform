export const TYRE_STORAGE_FILTER_ALL = '__all__' as const

/** Fee filter value: stored sets whose storage fee is not billed for the current season. */
export const TYRE_STORAGE_FEE_OPEN = 'OPEN' as const

export type TyreStorageListViewMode = 'all' | 'due'
export const TYRE_STORAGE_CONDITIONS = ['LOW_TREAD', 'TOO_OLD']
