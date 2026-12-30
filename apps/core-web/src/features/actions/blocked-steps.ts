/** Blocks every step of the record, also those only the search or a card of the page knows. */
export const ALL_STEPS_BLOCKED: readonly string[] = ['*']

export const isStepBlocked = (blocked: readonly string[], id: string) => blocked.includes('*') || blocked.includes(id)
