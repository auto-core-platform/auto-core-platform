import type { CreateLaborOperationPayload, LaborOperation } from '@/api/labor'

export type OperationFormState = {
  code: string
  description: string
  aw: string
  rate: string
  categoryId: string
  isActive: boolean
  /** AUT-4352: net fixed price; empty = none, 0 = free of charge. */
  fixedPrice?: string
  fixedFollowsGroup?: boolean
  /** Only filled for members who may see costs. */
  internalCost?: string
}

export const EMPTY_OPERATION_FORM: OperationFormState = {
  code: '',
  description: '',
  aw: '',
  rate: '',
  categoryId: '',
  isActive: true,
  fixedPrice: '',
  fixedFollowsGroup: false,
  internalCost: '',
}

const toInput = (value: number) => String(value).replace('.', ',')

export function operationToForm(operation: LaborOperation): OperationFormState {
  return {
    code: operation.code,
    description: operation.description,
    aw: toInput(operation.standardAw),
    rate: toInput(operation.hourlyRate),
    categoryId: typeof operation.categoryId === 'string' ? operation.categoryId : '',
    isActive: operation.isActive,
    fixedPrice: typeof operation.fixedPriceNet === 'number' ? toInput(operation.fixedPriceNet) : '',
    fixedFollowsGroup: operation.fixedPriceFollowsPriceGroup === true,
    internalCost: typeof operation.internalCost === 'number' ? toInput(operation.internalCost) : '',
  }
}

/** Parses "95,5" or "95.5" into a number with at most two decimals; null otherwise. */
export function parseOperationNumber(input: string): number | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  return Number(normalized)
}

export type OperationFormResult =
  | { ok: true; payload: CreateLaborOperationPayload }
  | { ok: false; field: 'code' | 'description' | 'aw' | 'rate' | 'fixedPrice' | 'internalCost' }

/** undefined: unreadable. An empty field clears a stored cost and is otherwise not sent. */
function internalCostPart(input: string, hadCost: boolean): Pick<CreateLaborOperationPayload, 'internalCost'> | undefined {
  if (!input.trim()) return hadCost ? { internalCost: null } : {}
  const cost = parseOperationNumber(input)
  return cost === null ? undefined : { internalCost: cost }
}

type FixedPricePart = Pick<CreateLaborOperationPayload, 'fixedPriceNet' | 'fixedPriceFollowsPriceGroup'>

/** undefined: unreadable. An empty field removes a stored fixed price and is otherwise not sent. */
function fixedPricePart(form: OperationFormState, hadFixedPrice: boolean): FixedPricePart | undefined {
  const input = form.fixedPrice ?? ''
  if (!input.trim()) return hadFixedPrice ? { fixedPriceNet: null, fixedPriceFollowsPriceGroup: false } : {}
  const price = parseOperationNumber(input)
  if (price === null) return undefined
  return { fixedPriceNet: price, fixedPriceFollowsPriceGroup: form.fixedFollowsGroup === true }
}

/** A fixed price needs no time. */
function operationAw(form: OperationFormState): number | null {
  if (!form.aw.trim() && form.fixedPrice?.trim()) return 0
  return parseOperationNumber(form.aw)
}

export function buildOperationPayload(
  form: OperationFormState,
  hadCost = false,
  hadFixedPrice = false,
): OperationFormResult {
  const code = form.code.trim()
  const description = form.description.trim()
  const aw = operationAw(form)
  const rate = parseOperationNumber(form.rate)
  if (!code) return { ok: false, field: 'code' }
  if (!description) return { ok: false, field: 'description' }
  if (aw === null) return { ok: false, field: 'aw' }
  if (rate === null || rate <= 0) return { ok: false, field: 'rate' }
  const fixed = fixedPricePart(form, hadFixedPrice)
  if (!fixed) return { ok: false, field: 'fixedPrice' }
  const cost = internalCostPart(form.internalCost ?? '', hadCost)
  if (!cost) return { ok: false, field: 'internalCost' }
  return {
    ok: true,
    payload: {
      code,
      description,
      standardAw: aw,
      hourlyRate: rate,
      categoryId: form.categoryId || undefined,
      isActive: form.isActive,
      ...fixed,
      ...cost,
    },
  }
}
