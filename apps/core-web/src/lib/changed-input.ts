/** Nothing entered: an untouched field may read as any of these. */
const isBlank = (value: unknown) => value === undefined || value === null || value === '' || value === false

const asRecord = (value: unknown): Record<string, unknown> | null =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null

/**
 * Whether two form states hold the same input. Empty values are all alike and a number equals its text, so an
 * untouched form never counts as changed only because a control registered or re-typed a value.
 */
export function isSameInput(current: unknown, initial: unknown): boolean {
    const a = asRecord(current)
    const b = asRecord(initial)
    if ((a || isBlank(current)) && (b || isBlank(initial))) {
        const keys = Object.keys({ ...a, ...b })
        return keys.every((key) => isSameInput(a?.[key], b?.[key]))
    }
    return String(current) === String(initial)
}
