import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { normalizeApiError } from './api-error'

/**
 * AUT-4447: two people editing one customer. A save names the values its editor saw; when one of them changed
 * meanwhile, the user decides per save whether theirs or the stored value stays. The dialog registers as host here.
 */
const CONFLICT_CODE = 'CUSTOMER_FIELD_CONFLICT'
const CUSTOM_PREFIX = 'custom_fields.'

export type CustomerValues = Record<string, unknown>
export type CustomerConflictRow = { field: string; mine: unknown; theirs: unknown }
/** `null`: closed without a choice; the save fails and the entry stays where it was typed. */
export type CustomerConflictChoice = 'mine' | 'theirs' | null
export type CustomerConflict = {
    rows: CustomerConflictRow[]
    current: CustomerValues
    /** Names for values the dialog cannot show itself, such as the picked bill-to customer. */
    shown: Record<string, string>
    resolve: (choice: CustomerConflictChoice) => void
}

let hosts = 0
let pending: CustomerConflict | null = null
const listeners = new Set<() => void>()

function setPending(next: CustomerConflict | null) {
    pending = next
    listeners.forEach((listener) => listener())
}

export const customerConflictStore = {
    subscribe(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
    },
    get: () => pending,
    registerHost() {
        hosts += 1
        return () => {
            hosts -= 1
            if (hosts === 0) pending?.resolve(null)
        }
    },
}

function ask(conflict: Omit<CustomerConflict, 'resolve'>): Promise<CustomerConflictChoice> {
    pending?.resolve(null)
    return new Promise((resolve) => {
        setPending({
            ...conflict,
            resolve: (choice) => {
                setPending(null)
                resolve(choice)
            },
        })
    })
}

const customOf = (values: CustomerValues) => (values.custom_fields ?? {}) as CustomerValues

const read = (values: CustomerValues, field: string) =>
    field.startsWith(CUSTOM_PREFIX) ? customOf(values)[field.slice(CUSTOM_PREFIX.length)] : values[field]

/** The fields a body writes; custom fields count one by one. */
const fieldsOf = (body: CustomerValues) =>
    Object.keys(body).flatMap((key) =>
        key === 'custom_fields' ? Object.keys(customOf(body)).map((custom) => CUSTOM_PREFIX + custom) : [key],
    )

const NUMERIC_FIELDS = new Set(['credit_limit', 'parts_discount_percent'])
const PHONE_LIST_FIELDS = new Set(['phone_numbers', 'further_phones'])

/** Stored lists keep no key order: each entry is read in the same one. */
function plainPhones(phones: unknown): unknown {
    if (!Array.isArray(phones)) return phones
    const list: Partial<CustomerPhoneNumber>[] = phones
    return list.length === 0
        ? null
        : list.map(({ phone, kind, note }) => ({ phone, kind: kind ?? null, note: note || null }))
}

/** Blank and an empty phone list are empty, a stored amount may come as text, an unset payment mode is "on account" (as the server compares). */
function plain(field: string, value: unknown): unknown {
    if (field === 'payment_mode' && (value ?? null) === null) return 'ON_ACCOUNT'
    if (value === undefined || value === null || value === '') return null
    if (PHONE_LIST_FIELDS.has(field)) return plainPhones(value)
    return NUMERIC_FIELDS.has(field) ? Number(value) : value
}

const same = (field: string, left: unknown, right: unknown) =>
    JSON.stringify(plain(field, left)) === JSON.stringify(plain(field, right))

function without(body: CustomerValues, fields: string[]): CustomerValues {
    const next = { ...body }
    const custom = { ...customOf(body) }
    for (const field of fields) {
        if (field.startsWith(CUSTOM_PREFIX)) delete custom[field.slice(CUSTOM_PREFIX.length)]
        else delete next[field]
    }
    if (body.custom_fields === undefined) return next
    if (Object.keys(custom).length === 0) delete next.custom_fields
    else next.custom_fields = custom
    return next
}

/** The seen values of the written fields; a field the editor never had is not checked. */
function expectedValues(body: CustomerValues, seen: CustomerValues): CustomerValues {
    const expected: CustomerValues = {}
    for (const field of fieldsOf(body)) {
        const value = read(seen, field)
        if (field.startsWith(CUSTOM_PREFIX)) {
            expected.custom_fields = { ...customOf(expected), [field.slice(CUSTOM_PREFIX.length)]: value ?? null }
        } else if (value !== undefined) {
            expected[field] = value
        }
    }
    return expected
}

const DISCARDED = 'conflictDiscarded'

/** True when the user kept the stored values, so nothing was saved. */
export const isDiscardedUpdate = (result: unknown): boolean =>
    typeof result === 'object' && result !== null && DISCARDED in result

type ConflictSave<TResult> = {
    data: object
    /** The record as the editor showed it when the edit began. */
    seen: object
    shown?: Record<string, string>
    send: (body: CustomerValues) => Promise<TResult>
    readCurrent: () => Promise<object>
}

type Step = { body: CustomerValues; seen: CustomerValues }

/** After a refusal: what to send next, or null when the user closed the question. */
async function settle({ body, seen }: Step, current: CustomerValues, shown: Record<string, string>): Promise<Step | null> {
    const stale = fieldsOf(body).filter((field) => !same(field, read(current, field), read(seen, field)))
    // Fields the user left as they were are not theirs to overwrite.
    const untouched = stale.filter((field) => same(field, read(body, field), read(seen, field)))
    const rows = stale
        .filter((field) => !untouched.includes(field) && !same(field, read(current, field), read(body, field)))
        .map((field) => ({ field, mine: read(body, field), theirs: read(current, field) }))
    const choice = rows.length ? await ask({ rows, current, shown }) : 'mine'
    if (choice === null) return null
    const dropped = choice === 'theirs' ? [...untouched, ...rows.map((row) => row.field)] : untouched
    return { body: without(body, dropped), seen: current }
}

const isAnswerable = (error: unknown) => hosts > 0 && normalizeApiError(error)?.code === CONFLICT_CODE

export async function saveWithConflictChoice<TResult>({ data, seen, shown = {}, send, readCurrent }: ConflictSave<TResult>): Promise<TResult> {
    let step: Step = { body: data as CustomerValues, seen: seen as CustomerValues }
    for (;;) {
        try {
            return await send({ ...step.body, expected_values: expectedValues(step.body, step.seen) })
        } catch (error) {
            if (!isAnswerable(error)) throw error
            const current = (await readCurrent()) as CustomerValues
            // A refusal the page cannot explain must not be sent again unchanged.
            if (!fieldsOf(step.body).some((field) => !same(field, read(current, field), read(step.seen, field)))) throw error
            const next = await settle(step, current, shown)
            if (!next) throw error
            if (fieldsOf(next.body).length === 0) return { ...current, [DISCARDED]: true } as TResult
            step = next
        }
    }
}
